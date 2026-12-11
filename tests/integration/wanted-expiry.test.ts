// Task 4.6 (plan/task-4.6.md): wanted.expire with the real worker code as souq_worker. BR37,
// DEC71, DEC87, TC38. The job closes the requests whose end has come with expires_at as their
// closure, notifies each requester once per end (in-app only), and a repeated run changes nothing.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { wantedExpire } from "../../apps/worker/src/jobs/wanted.expire.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { signUpMember } from "./_harness/users.ts";
import { closeWantedOf, fixtureWanted, wantedRow } from "./_harness/wanted.ts";
import { workerPool } from "./_harness/worker.ts";

const members: string[] = [];
let requester: string;

beforeAll(async () => {
  requester = (await signUpMember()).id;
  members.push(requester);
});

afterAll(async () => {
  await closeWantedOf(members);
  await closeDb();
});

async function runJob(): Promise<Record<string, unknown>> {
  const pool = workerPool();
  try {
    expect(await scalar<string>(pool, "select current_user::text")).toBe("souq_worker");
    const result = await wantedExpire.run(wantedExpire.payload.parse({}), {
      jobId: "0",
      attempt: 1,
      idempotencyKey: "job:test-wanted-expire",
      signal: new AbortController().signal,
      db: pool,
    });
    return result ?? {};
  } finally {
    await pool.end();
  }
}

async function notices(id: string): Promise<{ event_type: string; dedupe_key: string }[]> {
  const result = await dbPool().query<{ event_type: string; dedupe_key: string }>(
    `select event_type, dedupe_key from public.notification
      where recipient_id = $1 and context_type = 'wanted' and context_id = $2 order by created_at`,
    [requester, id],
  );
  return result.rows;
}

describe("wanted.expire (BR37, DEC71, DEC87)", () => {
  it("TC38 DEC87 the job closes an ended request at its end, once, with one in-app notice", async () => {
    const id = await fixtureWanted(requester, { ageDays: 61 });
    const before = await wantedRow(id);
    const result = await runJob();
    expect(result.closed).toBeGreaterThanOrEqual(1);
    const after = await wantedRow(id);
    expect(after).toMatchObject({
      status: "closed",
      closed_reason: "expired",
      first_closed_at: before.expires_at,
      closed_at: before.expires_at,
      version: (before.version as number) + 1,
      created_at: before.created_at,
    });
    expect((await notices(id)).map((row) => row.event_type)).toEqual(["wanted.expired"]);
    // No email for this event (DEC87: in-app only).
    expect(
      await scalar<number>(
        dbPool(),
        `select count(*)::int from app.job j
           join public.notification n on n.id::text = j.payload ->> 'notification_id'
          where n.context_id = $1 and j.kind = 'email.send'`,
        [id],
      ),
    ).toBe(0);

    // DEC71: a repeated run changes nothing and notifies nothing more.
    await runJob();
    expect(await wantedRow(id)).toEqual(after);
    expect(await notices(id)).toHaveLength(1);
  });

  it("DEC87 a reopened request that ends again gets a second notice, and an active one is untouched", async () => {
    // DEC101: first end at day 30, reopened, then ended at day 60.
    const id = await fixtureWanted(requester, {
      ageDays: 61,
      expiresAfterDays: 60,
      reopenCount: 1,
      firstClosedAfterDays: 30,
    });
    const running = await fixtureWanted(requester, { ageDays: 1 });
    await dbPool().query(
      `insert into public.notification (recipient_id, event_type, context_type, context_id, dedupe_key)
       select $1, 'wanted.expired', 'wanted', w.id,
              'wanted.expired:' || w.id::text || ':'
                || to_char((w.created_at + interval '30 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
         from public.wanted_request w where w.id = $2`,
      [requester, id],
    );
    await runJob();
    expect(await wantedRow(id)).toMatchObject({
      status: "closed",
      closed_reason: "expired",
      reopen_count: 1,
    });
    // The first closure stays the first one (day 30), the closure is the end (day 60).
    const row = await wantedRow(id);
    expect((row.first_closed_at as Date).getTime()).toBeLessThan((row.closed_at as Date).getTime());
    expect(await notices(id)).toHaveLength(2);
    expect((await wantedRow(running)).status).toBe("active");
  });

  it("DEC71 a request locked by an owner's action is skipped, then closed by the next run", async () => {
    const id = await fixtureWanted(requester, { ageDays: 61 });
    const client = await dbPool().connect();
    try {
      await client.query("begin");
      await client.query("select 1 from public.wanted_request where id = $1 for update", [id]);
      await runJob();
      expect((await wantedRow(id)).status).toBe("active");
      await client.query("rollback");
    } finally {
      client.release();
    }
    await runJob();
    expect((await wantedRow(id)).status).toBe("closed");
  });

  it("wanted.expire is granted to souq_worker only", async () => {
    const grants = await dbPool().query<{ grantee: string }>(
      `select grantee::regrole::text as grantee
         from pg_proc p, aclexplode(p.proacl)
        where p.oid = 'app.expire_wanted_requests(integer)'::regprocedure
          and privilege_type = 'EXECUTE' and grantee <> p.proowner`,
    );
    expect(grants.rows.map((row) => row.grantee)).toEqual(["souq_worker"]);
  });
});
