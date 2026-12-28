// Task 8.1 (plan/task-8.1.md, DEC119): the final deletion of an account, 30 days after its request.
// FR72, DEC41, DEC61, DEC71, DEC81, RET06, TC59. With the real server code, the real images in
// Storage and the real worker jobs. Needs `pnpm db:start`; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { t } from "@souq/i18n";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { requestDeletion } from "../../apps/web/lib/account/deletion.ts";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  readConversation,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  readConversationWithMessages,
  sendMessage,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import { changeDeal, createDeal, readDeal } from "../../apps/web/lib/deals/deals.ts";
import { createReport } from "../../apps/web/lib/reports/reports.ts";
import { createReview } from "../../apps/web/lib/reviews/reviews.ts";
import { flowContext, flowEnv, jsonRequest, outcome } from "./_harness/auth-flow.ts";
import { setClock } from "./_harness/clock.ts";
import { closeDb, dbError, dbPool, rolledBack, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing, uniqueWord } from "./_harness/market.ts";
import {
  avatarJobs,
  patchProfile,
  profileReviews,
  readyAvatar,
  runAvatarPublish,
} from "./_harness/profile.ts";
import { DAY, dueAt, runRetentionJob } from "./_harness/retention.ts";
import { actAs, memberClaims } from "./_harness/roles.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { assertRan, objectExists, runMediaCleanup, signer, trace } from "./_harness/storage.ts";
import { authSignup, signUpMember, type TestMember } from "./_harness/users.ts";
import { fixtureWanted } from "./_harness/wanted.ts";
import { webDb } from "./_harness/web.ts";

const db = webDb();

interface Member extends TestMember {
  identity: Identity;
}

async function newMember(name?: string): Promise<Member> {
  const member = await signUpMember(name);
  const { identity } = await memberIdentity(member);
  return { ...member, identity };
}

function ctx(identity: Identity | null): InboxContext & MessagesContext {
  return {
    db,
    supabaseUrl: inject("stack").apiUrl,
    signer: signer(),
    appSecret: TEST_APP_SECRET,
    traceId: trace(),
    identity: () => Promise.resolve(identity),
  };
}

function keyed(path: string, body: unknown): Request {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify(body),
  });
}

/** The deletion was requested `days` ago (DEC41), as API026 leaves the account. */
async function requestedDaysAgo(id: string, days: number): Promise<void> {
  await dbPool().query(
    `update public.account_control
        set deletion_requested_at = now() - make_interval(days => $2), version = version + 1
      where user_id = $1`,
    [id, days],
  );
}

/** Commits the purge of this one account, as the worker's role. */
async function purge(id: string): Promise<boolean> {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("set local role souq_worker");
    const done = await scalar<boolean>(client, "select app.purge_account($1)", [id]);
    await client.query("commit");
    return done;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** Every table of public, app and auth with a row whose text holds one of the needles. */
async function traces(needles: readonly string[]): Promise<string[]> {
  const { rows: tables } = await dbPool().query<{ name: string }>(
    `select format('%I.%I', n.nspname, c.relname) as name
       from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'app', 'auth') and c.relkind in ('r', 'p')
      order by 1`,
  );
  expect(tables.length).toBeGreaterThan(40);
  const found: string[] = [];
  for (const { name } of tables) {
    const count = await scalar<number>(
      dbPool(),
      `select count(*)::int from ${name} t
        where exists (select 1 from unnest($1::text[]) x where strpos(lower(t::text), lower(x)) > 0)`,
      [needles],
    );
    if (count > 0) found.push(name);
  }
  return found;
}

let gone: Member;
let other: Member;
let third: Member;
let word: string;
let name: string;

beforeAll(async () => {
  word = uniqueWord();
  name = `راحل ${word}`;
  [gone, other, third] = await Promise.all([newMember(name), newMember("طرف باقٍ"), newMember()]);
});

afterAll(async () => {
  await dbPool().query(
    `update public.listing set previous_status = status, status = 'archived',
            archive_reason = 'owner', archived_at = now()
      where seller_id = any($1::uuid[]) and status <> 'archived'`,
    [[other.id, third.id]],
  );
  await db.end();
  await closeDb();
});

describe("FR72, DEC119 the final deletion", () => {
  it("TC59 no trace of the address or the name is left, and the other party keeps their records", async () => {
    // The account as it is after a real use.
    const avatar = await readyAvatar(db, gone.identity);
    expect((await patchProfile(db, gone.identity, gone.id, { avatar_id: avatar })).status).toBe(
      200,
    );
    assertRan(await runAvatarPublish(gone.id));
    expect(await objectExists("media-public", `${avatar}/w150.webp`)).toBe(true);

    const sold = await fixtureListing(gone.id, {
      title: `كتاب ${uniqueWord()}`,
      priceMinor: 20_000,
    });
    const quiet = await fixtureListing(gone.id, { title: `مكتب ${uniqueWord()}` });
    const wanted = await fixtureWanted(gone.id);
    const { conversation } = await startConversation(
      jsonRequest("/api/conversations", { listing_id: sold }),
      ctx(other.identity),
    );
    const say = (from: Member, body: string) =>
      sendMessage(
        jsonRequest(`/api/conversations/${conversation.id}/messages`, {
          client_message_id: randomUUID(),
          body,
        }),
        ctx(from.identity),
        conversation.id,
      );
    await say(other, "هل ما زال متاحاً؟");
    await say(gone, "نعم متاح");
    const { deal } = await createDeal(
      keyed("/api/deals", { conversation_id: conversation.id }),
      ctx(gone.identity),
    );
    await changeDeal(
      jsonRequest(`/api/deals/${deal.id}/confirm`, { expected_version: deal.version }),
      ctx(other.identity),
      deal.id,
      "confirm",
    );
    for (const [author, rating] of [
      [gone, 4],
      [other, 5],
    ] as const) {
      await createReview(
        keyed(`/api/deals/${deal.id}/reviews`, { rating, comment: "تقييم تجريبي" }),
        ctx(author.identity),
        deal.id,
      );
    }
    // A report on the member holds their name twice: in its label and in its evidence.
    const report = await createReport(
      keyed("/api/reports", { target_type: "user", target_id: gone.id, reason: "harassment" }),
      ctx(third.identity),
    );
    const otherListing = await fixtureListing(other.id, { title: `كرسي ${uniqueWord()}` });
    await dbPool().query(
      `with a as (insert into public.favorite (user_id, listing_id) values ($1, $3)),
            b as (insert into public.block (blocker_id, blocked_id) values ($1, $4), ($2, $1)),
            c as (insert into public.member_whatsapp (user_id, country, e164, enabled)
                  values ($1, 'SA', '+999' || '500000001', true)),
            d as (insert into public.moderation_log
                    (actor_id, action, target_type, target_id, target_user_id, reason, previous_name)
                  values ($4, 'reset_display_name', 'user', $1, $1, 'سبب تجريبي', $5))
       insert into public.notification_preference (user_id) values ($1)
       on conflict do nothing`,
      [gone.id, other.id, otherListing, third.id, name],
    );
    expect(await traces([gone.email, word])).toEqual(
      expect.arrayContaining([
        "auth.audit_log_entries",
        "auth.identities",
        "auth.users",
        "public.moderation_log",
        "public.profile",
        "public.report",
        "public.report_evidence",
      ]),
    );

    await requestedDaysAgo(gone.id, 31);
    expect(await purge(gone.id)).toBe(true);

    // The owner's required check: every table of public, app and auth.
    expect(await traces([gone.email, word])).toEqual([]);
    const authTables = (await traces([gone.id])).filter((table) => table.startsWith("auth."));
    expect(authTables).toEqual([]);

    // What stays of the account: the internal row.
    const { rows } = await dbPool().query(
      `select p.display_name, p.auth_user_id, p.college_id, p.avatar_id, p.hidden_from_public,
              p.deleted_at is not null as deleted,
              (select count(*)::int from public.favorite where user_id = $1) as favorites,
              (select count(*)::int from public.block where $1 in (blocker_id, blocked_id)) as blocks,
              (select count(*)::int from public.notification where recipient_id = $1) as notices,
              (select count(*)::int from public.notification_preference where user_id = $1) as prefs,
              (select count(*)::int from public.policy_acknowledgment where user_id = $1) as policies,
              (select count(*)::int from public.member_whatsapp where user_id = $1) as whatsapp,
              (select count(*)::int from app.idempotency_record where actor_key = $1::text) as keys
         from public.profile p where p.id = $1`,
      [gone.id],
    );
    expect(rows[0]).toEqual({
      display_name: "عضو سابق",
      auth_user_id: null,
      college_id: null,
      avatar_id: null,
      hidden_from_public: true,
      deleted: true,
      favorites: 0,
      blocks: 0,
      notices: 0,
      prefs: 0,
      policies: 0,
      whatsapp: 0,
      keys: 0,
    });

    // DEC119 b: the unused contents are gone, the listing of the deal is erased.
    const { rows: contents } = await dbPool().query(
      `select (select count(*)::int from public.listing where id = $1) as quiet,
              (select count(*)::int from public.wanted_request where id = $2) as wanted,
              (select status::text || ' ' || archive_reason::text || ' ' || title
                 from public.listing where id = $3) as sold`,
      [quiet, wanted, sold],
    );
    expect(contents[0]).toEqual({
      quiet: 0,
      wanted: 0,
      sold: "archived account_deletion إعلان محذوف",
    });

    // What the other party sees: the messages, the item, the deal and the review, no name.
    const seen = await readConversationWithMessages(ctx(other.identity), conversation.id, {
      before: null,
      after: null,
      limit: 50,
    } as never);
    expect(seen.conversation).toMatchObject({
      other_party_available: false,
      other_party_deleted: true,
      other_party: { display_name: "عضو سابق", avatar: null, college: null },
      capabilities: { can_message: false },
    });
    expect(seen.conversation.context.title).toMatch(/^كتاب /);
    expect(seen.conversation.context.price_minor).toBe(20_000);
    expect(seen.page.items.map((item) => item.body)).toEqual(
      expect.arrayContaining(["هل ما زال متاحاً؟", "نعم متاح"]),
    );
    const kept = await readDeal(ctx(other.identity), deal.id);
    expect(kept).toMatchObject({
      status: "completed",
      conversation_available: true,
      other_party: { display_name: "عضو سابق" },
      my_review: { rating: 5 },
      received_review: { rating: 4 },
    });
    const reviews = await profileReviews(db, other.id);
    expect(JSON.stringify(reviews)).not.toContain(word);
    const denied = await outcome(async () =>
      Response.json(await readConversation(ctx(third.identity), conversation.id)),
    );
    expect(denied.status).toBe(404);
    expect(
      await scalar(dbPool(), "select status::text from public.report where id = $1", [
        report.receipt.id,
      ]),
    ).toBe("received");

    // The files: the public copies at once, the private ones with the next clean-up, but the
    // picture that is evidence of the open report stays (DEC119 f).
    const jobs = await avatarJobs(gone.id);
    expect(jobs.at(-1)?.payload).toMatchObject({ detached_media_id: avatar });
    assertRan(await runAvatarPublish(gone.id, avatar));
    expect(await objectExists("media-public", `${avatar}/w150.webp`)).toBe(false);
    await runMediaCleanup();
    expect(await objectExists("media-private", `${avatar}/w150.webp`)).toBe(true);
    await dbPool().query(
      `update public.report set status = 'dismissed', closed_at = now() - interval '366 days'
        where id = $1`,
      [report.receipt.id],
    );
    await runMediaCleanup();
    expect(await objectExists("media-private", `${avatar}/w150.webp`)).toBe(false);

    // DEC71: a second run finds nothing. The audit has the internal id only, once.
    expect(await purge(gone.id)).toBe(false);
    expect(
      await scalar(
        dbPool(),
        `select array_agg(metadata_minimal::text) from app.audit_event
          where action = 'account.purged' and target_id = $1`,
        [gone.id],
      ),
    ).toEqual(["{}"]);

    // The address is free again, for a new account with nothing of the old one.
    const again = await authSignup(gone.email, "عضو جديد");
    expect(again.status).toBe(200);
    const newId = await scalar<string>(
      dbPool(),
      "select id::text from auth.users where email = $1",
      [gone.email],
    );
    expect(newId).not.toBe(gone.id);
  });

  it("TC59 day 29 is not due, day 30 is, and a recovered account is not", async () => {
    const member = await signUpMember();
    await requestedDaysAgo(member.id, 0);
    const requested = await scalar<Date>(
      dbPool(),
      "select deletion_requested_at from public.account_control where user_id = $1",
      [member.id],
    );
    const at = (days: number, ms = 0) => new Date(requested.getTime() + days * DAY + ms);
    expect(await dueAt("due_accounts", member.id, at(29))).toBe(false);
    expect(await dueAt("due_accounts", member.id, at(30, -1))).toBe(false);
    expect(await dueAt("due_accounts", member.id, at(30, 1))).toBe(true);
    expect(await purge(member.id)).toBe(false);
    await rolledBack(async (client) => {
      await client.query(
        "update public.account_control set deletion_requested_at = null where user_id = $1",
        [member.id],
      );
      await setClock(client, at(31));
      await client.query("set local role souq_worker");
      expect(await scalar(client, "select app.purge_account($1)", [member.id])).toBe(false);
    });
  });

  it("DEC119 g a banned account with a recorded request is deleted on time, and stays banned", async () => {
    const member = await signUpMember();
    await dbPool().query("update public.account_control set status = 'banned' where user_id = $1", [
      member.id,
    ]);
    await requestedDaysAgo(member.id, 31);
    expect(await purge(member.id)).toBe(true);
    expect(await traces([member.email])).toEqual([]);
    expect(
      await scalar(dbPool(), "select status::text from public.account_control where user_id = $1", [
        member.id,
      ]),
    ).toBe("banned");
  });

  it("the evidence of a report changes only by the name of a deleted account", async () => {
    await rolledBack(async (client) => {
      const id = await scalar<string>(
        client,
        `with r as (insert into public.report (reporter_id, target_type, target_id, target_user_id, reason)
                    values ($1, 'user', $2, $2, 'spam') returning id)
         insert into public.report_evidence (report_id, position, captured_at, content)
         select id, 1, now(), '{"display_name": "اسم", "user_id": "x"}' from r returning id::text`,
        [third.id, other.id],
      );
      await client.query("select set_config('app.account_purge', 'on', true)");
      for (const content of [
        '{"display_name": "اسم آخر", "user_id": "x"}',
        '{"display_name": "عضو سابق", "user_id": "y"}',
      ]) {
        await client.query("savepoint s");
        expect(
          await dbError(
            client,
            `update public.report_evidence set content = '${content}' where id = '${id}'`,
          ),
        ).toMatchObject({ code: "P0001" });
        await client.query("rollback to savepoint s");
      }
    });
  });
});

describe("DEC119 h an account with a management role", () => {
  it("API026 refuses it with its own code, and the account goes on working", async () => {
    const staff = await newMember();
    await dbPool().query(
      "insert into public.role_grant (user_id, role, granted_by, reason) values ($1, 'moderator', $2, 'اختبار')",
      [staff.id, other.id],
    );
    const request = () =>
      outcome(() =>
        requestDeletion(
          jsonRequest("/api/profile/me/deletion", { acknowledge: true }),
          flowContext(flowEnv(), db, staff.identity),
        ),
      );
    const refused = await request();
    expect(refused.status).toBe(403);
    expect(refused.code).toBe("STAFF_ROLE_ACTIVE");
    expect(t("errors.api.STAFF_ROLE_ACTIVE")).toBe(
      "لا يمكن حذف حساب له دور في الإدارة. يُسحب الدور أولاً.",
    );
    expect(
      await scalar(
        dbPool(),
        "select deletion_requested_at from public.account_control where user_id = $1",
        [staff.id],
      ),
    ).toBeNull();

    // The second protection: a request recorded another way is passed over and counted.
    await rolledBack(async (client) => {
      await client.query(
        `update public.account_control set deletion_requested_at = now() - interval '31 days'
          where user_id = $1`,
        [staff.id],
      );
      const { result, lines } = await runRetentionJob(client, "account.purge", {
        mode: "delete",
        limit: 10_000,
      });
      expect(Number(result.skipped)).toBeGreaterThanOrEqual(1);
      expect(lines.at(-1)?.event).toBe("retention.type");
      expect(
        await scalar(client, "select deleted_at from public.profile where id = $1", [staff.id]),
      ).toBeNull();
      await client.query("set local role souq_worker");
      expect(await scalar(client, "select app.purge_account($1)", [staff.id])).toBe(false);
    });

    // Once the role is revoked, the request passes.
    await dbPool().query(
      "update public.role_grant set revoked_at = now(), revoked_by = $2, revoke_reason = 'اختبار' where user_id = $1",
      [staff.id, other.id],
    );
    expect((await request()).status).toBe(202);
  });
});

describe("DEC119 i and j the job", () => {
  async function dueMembers(client: import("pg").PoolClient, count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let n = 0; n < count; n += 1) ids.push((await signUpMember()).id);
    await client.query(
      `update public.account_control set deletion_requested_at = now() - interval '31 days'
        where user_id = any($1::uuid[])`,
      [ids],
    );
    return ids;
  }
  const deletedOf = (client: import("pg").PoolClient, ids: string[]) =>
    scalar<number>(
      client,
      "select count(*)::int from public.profile where id = any($1::uuid[]) and deleted_at is not null",
      [ids],
    );

  it("count deletes nothing, more than the limit deletes nothing, and delete deletes", async () => {
    await rolledBack(async (client) => {
      const ids = await dueMembers(client, 2);
      const counted = await runRetentionJob(client, "account.purge", { mode: "count" });
      expect(counted.result).toMatchObject({ deleted: 0 });
      expect(await deletedOf(client, ids)).toBe(0);

      const over = await runRetentionJob(client, "account.purge", { mode: "delete", limit: 1 });
      expect(over.lines).toHaveLength(1);
      expect(over.lines[0]).toMatchObject({
        level: "error",
        event: "retention.over_limit",
        fields: { type: "accounts", limit: 1 },
      });
      expect(await deletedOf(client, ids)).toBe(0);

      const done = await runRetentionJob(client, "account.purge", {
        mode: "delete",
        limit: 10_000,
      });
      expect(Number(done.result.deleted)).toBeGreaterThanOrEqual(2);
      expect(await deletedOf(client, ids)).toBe(2);
      expect(JSON.stringify(done.lines)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}|@/);
      await client.query("set constraints all immediate");

      const again = await runRetentionJob(client, "account.purge", {
        mode: "delete",
        limit: 10_000,
      });
      expect(again.result).toMatchObject({ due: 0, deleted: 0 });
    });
  });

  it("DEC77 app.accounts_due(): a member's identity changes nothing", async () => {
    await rolledBack(async (client) => {
      const [id] = await dueMembers(client, 1);
      const list = async () => {
        const { rows } = await client.query<{ user_id: string }>(
          "select user_id::text, staff from app.accounts_due()",
        );
        return rows;
      };
      await actAs(client, "souq_worker");
      const plain = await list();
      expect(plain).toContainEqual({ user_id: id, staff: false });
      await actAs(client, "souq_worker", memberClaims(third.id));
      expect(await list()).toEqual(plain);
    });
  });

  it("DEC77 app.accounts_due(): a guest and the web app cannot call it", async () => {
    for (const role of ["anon", "authenticated", "souq_web"] as const) {
      for (const sql of [
        "select * from app.accounts_due()",
        `select app.purge_account('${other.id}')`,
      ]) {
        await rolledBack(async (client) => {
          await actAs(client, role);
          expect(await dbError(client, sql)).toMatchObject({ code: "42501" });
        });
      }
    }
  });
});
