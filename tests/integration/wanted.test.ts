// Task 4.6 (plan/task-4.6.md): wanted requests with the real server code (lib/wanted/*.ts) and the
// real database. FR25 to FR27, UC08, UC09, BR37, DEC18, DEC19, DEC87, RL05, API042 to API047,
// TC10, TC11, TC37, TC38, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  WANTED_ACTIVE_MAX,
  WANTED_BUDGET_MAX_MINOR,
  WANTED_DESCRIPTION_MAX,
  WANTED_EDITS_PER_HOUR,
  WANTED_INITIAL_DAYS,
  WANTED_LIFETIME_DAYS,
  WANTED_REOPEN_WINDOW_DAYS,
  WANTED_TITLE_MAX,
} from "@souq/domain";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import type { OwnerWanted } from "../../apps/web/lib/wanted/manage.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { resetRl05 } from "./_harness/listings.ts";
import { activeMeetingPoint, uniqueWord } from "./_harness/market.ts";
import { limitedSession, memberIdentity } from "./_harness/sessions.ts";
import { signUpMember } from "./_harness/users.ts";
import {
  closeWantedOf,
  createOutcome,
  editWantedOutcome,
  fixtureWanted,
  myWanted,
  publicWanted,
  resetDec87,
  searchWantedAs,
  transitionWantedOutcome,
  wantedBody,
  wantedFilters,
  wantedRow,
} from "./_harness/wanted.ts";
import { changeMember, webDb, withdrawAcknowledgments } from "./_harness/web.ts";

const db = webDb();
const DAY = 86_400_000;

interface Member {
  id: string;
  identity: Identity;
}

const members: string[] = [];

async function newMember(): Promise<Member> {
  const member = await signUpMember();
  const { identity } = await memberIdentity(member);
  members.push(member.id);
  return { id: member.id, identity };
}

let owner: Member;
let other: Member;

beforeAll(async () => {
  owner = await newMember();
  other = await newMember();
});

// Each test starts under the 20-request cap (RL05): the owner's active requests of earlier tests
// are closed first.
beforeEach(async () => {
  await closeWantedOf([owner.id]);
});

afterAll(async () => {
  await closeWantedOf(members);
  for (const id of members) {
    await resetRl05(id);
    await resetDec87(id);
  }
  await db.end();
  await closeDb();
});

const SUSPEND =
  "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1";
const REQUEST_DELETION =
  "update public.account_control set deletion_requested_at = now() where user_id = $1";

function data(result: { body?: unknown }): OwnerWanted {
  return (result.body as { data: OwnerWanted }).data;
}

/** Publishes one request for the member (RL05 reset first, so a file can publish many). */
async function publish(
  member: Member,
  overrides: Record<string, unknown> = {},
): Promise<OwnerWanted> {
  await resetRl05(member.id);
  const result = await createOutcome(db, member.identity, await wantedBody(overrides));
  expect(result.status).toBe(201);
  return data(result);
}

function act(member: Member, item: { id: string; version: number }, action: string) {
  return transitionWantedOutcome(db, member.identity, item.id, {
    action,
    expected_version: item.version,
  });
}

async function versionOf(id: string): Promise<number> {
  return (await wantedRow(id)).version as number;
}

describe("task 4.6: the limits are the same in the database and @souq/domain", () => {
  it("DEC18 DEC19 DEC87 RL05 the functions and CHECKs use the domain's values", async () => {
    const source = async (signature: string) =>
      scalar<string>(dbPool(), "select prosrc from pg_proc where oid = $1::regprocedure", [
        signature,
      ]);
    const create = await source("app.create_wanted(uuid, jsonb)");
    expect(create).toContain("'RL05:hour', v_key_hash, 5, '1 hour'");
    expect(create).toContain("'RL05:day', v_key_hash, 20, '1 day'");
    expect(create).toContain(`>= ${String(WANTED_ACTIVE_MAX)}`);
    expect(create).toContain(`interval '${String(WANTED_INITIAL_DAYS)} days'`);
    const update = await source("app.update_wanted(uuid, integer, jsonb)");
    expect(update).toContain(`'DEC87:hour',`);
    expect(update).toContain(`    ${String(WANTED_EDITS_PER_HOUR)},\n    '1 hour'`);
    const reopen = await source(
      "app.wanted_reopen_deadline(public.wanted_status, smallint, timestamptz, timestamptz)",
    );
    expect(reopen).toContain(`interval '${String(WANTED_REOPEN_WINDOW_DAYS)} days'`);
    expect(reopen).toContain(`interval '${String(WANTED_LIFETIME_DAYS)} days'`);
    const checks = await dbPool().query<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.wanted_request'::regclass and contype = 'c'`,
    );
    const all = checks.rows.map((row) => row.def).join("\n");
    expect(all).toContain(`char_length(title) <= ${String(WANTED_TITLE_MAX)}`);
    expect(all).toContain(`char_length(description) <= ${String(WANTED_DESCRIPTION_MAX)}`);
    expect(all).toContain(`budget_minor <= ${String(WANTED_BUDGET_MAX_MINOR)}`);
    expect(all).toContain(`'${String(WANTED_LIFETIME_DAYS)} days'`);
  });
});

describe("API045: publish a wanted request (FR26, UC08, DEC18, RL05)", () => {
  it("UC08 publishes one active request for 60 days, and the same key returns the same request", async () => {
    await resetRl05(owner.id);
    const body = await wantedBody({ title: `طلب منع التكرار ${uniqueWord()}` });
    const key = randomUUID();
    const first = await createOutcome(db, owner.identity, body, key);
    expect(first.status).toBe(201);
    const wanted = data(first);
    expect(wanted).toMatchObject({
      status: "active",
      reopen_count: 0,
      closed_reason: null,
      first_closed_at: null,
      reopen_available_until: null,
      moderation_hidden: false,
      version: 1,
      requester_student_badge: false,
    });
    expect(Date.parse(wanted.expires_at) - Date.parse(wanted.created_at)).toBe(
      WANTED_INITIAL_DAYS * DAY,
    );

    const again = await createOutcome(db, owner.identity, body, key);
    expect(again.status).toBe(200);
    expect(data(again).id).toBe(wanted.id);
    expect(await createOutcome(db, owner.identity, { ...body, urgent: true }, key)).toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });
    expect(await createOutcome(db, owner.identity, body, null)).toMatchObject({ status: 400 });
  });

  it("FR26 the requester is the session's member: any other field is BAD_REQUEST", async () => {
    for (const extra of [
      { requester_id: other.id },
      { status: "found" },
      { created_at: new Date().toISOString() },
      { reopen_count: 1 },
    ]) {
      expect(await createOutcome(db, owner.identity, await wantedBody(extra))).toMatchObject({
        status: 400,
        code: "BAD_REQUEST",
      });
    }
    // budget_minor is required, null included (WantedInput): "no stated budget" is said, not left out.
    const missing = await wantedBody();
    delete missing.budget_minor;
    const result = await createOutcome(db, owner.identity, missing);
    expect(result).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
    expect(result.fieldErrors).toEqual([{ field: "budget_minor", code: "required" }]);
  });

  it("TC37 wanted budgets null, zero and 50,000 and text limits", async () => {
    for (const budget of [null, 0, 1, WANTED_BUDGET_MAX_MINOR]) {
      const wanted = await publish(owner, { budget_minor: budget });
      expect(wanted.budget_minor).toBe(budget);
      expect((await wantedRow(wanted.id)).budget_minor).toBe(budget);
    }
    // Out of range is a field rule (422); not an integer or not a number is the structure (400).
    for (const [budget, status] of [
      [WANTED_BUDGET_MAX_MINOR + 1, 422],
      [-1, 422],
      [1.5, 400],
      ["100", 400],
    ] as const) {
      await resetRl05(owner.id);
      const refused = await createOutcome(
        db,
        owner.identity,
        await wantedBody({ budget_minor: budget, title: `ميزانية مرفوضة ${String(budget)}` }),
      );
      expect(refused.status).toBe(status);
    }
    // The text limits in code points after NFC and trim, the same in the server and the database.
    const cases: [Record<string, unknown>, string | null][] = [
      [{ title: "ابجد" }, "title:too_small"],
      [{ title: "  ابجده  " }, null],
      [{ title: "ب".repeat(WANTED_TITLE_MAX) }, null],
      [{ title: "ب".repeat(WANTED_TITLE_MAX + 1) }, "title:too_big"],
      [{ title: "\u{1F4DA}".repeat(5) }, null],
      [{ description: "١٢٣٤٥٦٧٨٩" }, "description:too_small"],
      [{ description: "ب".repeat(10) }, null],
      [{ description: "ب".repeat(WANTED_DESCRIPTION_MAX) }, null],
      [{ description: "ب".repeat(WANTED_DESCRIPTION_MAX + 1) }, "description:too_big"],
    ];
    for (const [overrides, expected] of cases) {
      await resetRl05(owner.id);
      const result = await createOutcome(db, owner.identity, await wantedBody(overrides));
      if (expected === null) {
        expect(result.status).toBe(201);
      } else {
        const [field, code] = expected.split(":");
        expect(result).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
        expect(result.fieldErrors).toEqual([{ field, code }]);
      }
    }
    // The database refuses them too, whatever wrote them (CHECK, 23514).
    const stored = await fixtureWanted(owner.id);
    for (const [column, value] of [
      ["title", "ب".repeat(WANTED_TITLE_MAX + 1)],
      ["description", "قصير"],
      ["budget_minor", WANTED_BUDGET_MAX_MINOR + 1],
      ["budget_minor", -1],
    ] as const) {
      await expect(
        dbPool().query(`update public.wanted_request set ${column} = $2 where id = $1`, [
          stored,
          value,
        ]),
      ).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("FR26 an inactive category or meeting point is unavailable, a missing place is null", async () => {
    const point = await activeMeetingPoint();
    const placed = await publish(owner, { location_id: point });
    expect(placed.location?.id).toBe(point);
    const unplaced = await publish(owner, {});
    expect(unplaced.location).toBeNull();
    await dbPool().query("update public.meeting_point set is_active = false where id = $1", [
      point,
    ]);
    try {
      await resetRl05(owner.id);
      const result = await createOutcome(
        db,
        owner.identity,
        await wantedBody({ location_id: point }),
      );
      expect(result).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
      expect(result.fieldErrors).toEqual([{ field: "location_id", code: "unavailable" }]);
      // A stored one that is not changed stays (an edit of another field).
      expect(
        await editWantedOutcome(db, owner.identity, placed.id, {
          urgent: true,
          expected_version: placed.version,
        }),
      ).toMatchObject({ status: 200 });
    } finally {
      await dbPool().query("update public.meeting_point set is_active = true where id = $1", [
        point,
      ]);
    }
  });

  it("RL05 the hour's counter is the listings' one, and 20 active requests is LIMIT_REACHED", async () => {
    const member = await newMember();
    // Four listings published this hour, as app.publish_listing counts them.
    await dbPool().query(
      `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
       values ('RL05:hour', sha256(convert_to($1::text, 'UTF8')),
               date_bin('1 hour', now(), '2000-01-01 00:00:00+00'), 4,
               date_bin('1 hour', now(), '2000-01-01 00:00:00+00') + interval '2 days')`,
      [member.id],
    );
    expect(await createOutcome(db, member.identity, await wantedBody())).toMatchObject({
      status: 201,
    });
    const refused = await createOutcome(db, member.identity, await wantedBody());
    expect(refused).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(refused.retryAfter).toBeGreaterThan(0);

    // 19 more active ones (20 with the first); an active one past its end does not count.
    for (let index = 0; index < WANTED_ACTIVE_MAX - 1; index += 1) {
      await fixtureWanted(member.id);
    }
    await fixtureWanted(member.id, { ageDays: 61 });
    await resetRl05(member.id);
    expect(await createOutcome(db, member.identity, await wantedBody())).toMatchObject({
      status: 422,
      code: "LIMIT_REACHED",
    });
    // Two at once at 19: the profile lock lets one through.
    await dbPool().query(
      `update public.wanted_request set status = 'closed', closed_reason = 'owner',
              closed_at = now(), first_closed_at = now()
        where id = (select id from public.wanted_request
                     where requester_id = $1 and status = 'active' and expires_at > now() limit 1)`,
      [member.id],
    );
    await resetRl05(member.id);
    const both = await Promise.all([
      createOutcome(db, member.identity, await wantedBody()),
      createOutcome(db, member.identity, await wantedBody()),
    ]);
    expect(both.map((result) => result.status).sort()).toEqual([201, 422]);
  });

  it("x-access member: a guest, a recovery session and a member who may not write are refused", async () => {
    expect(await createOutcome(db, null, await wantedBody())).toMatchObject({ status: 401 });
    await expect(myWanted(db, null)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    const limited = await memberIdentity(await limitedSession());
    expect(await createOutcome(db, limited.identity, await wantedBody())).toMatchObject({
      status: 403,
      code: "RECOVERY_SESSION_ONLY",
    });
    const mine = await publish(owner);
    const cases: [string, string][] = [
      ["TERMS_NOT_ACKNOWLEDGED", ""],
      [
        "ACCOUNT_RESTRICTED",
        "update public.account_control set status = 'banned' where user_id = $1",
      ],
      ["DELETION_PENDING", REQUEST_DELETION],
    ];
    for (const [code, sql] of cases) {
      const member = await newMember();
      if (code === "TERMS_NOT_ACKNOWLEDGED") await withdrawAcknowledgments(member.id);
      else await changeMember(member.id, sql);
      expect(await createOutcome(db, member.identity, await wantedBody())).toMatchObject({
        status: 403,
        code,
      });
      expect(
        await editWantedOutcome(db, member.identity, mine.id, {
          urgent: true,
          expected_version: mine.version,
        }),
      ).toMatchObject({ status: 403, code });
      await expect(myWanted(db, member.identity)).rejects.toMatchObject({ code });
    }
  });
});

describe("API046 and API047: the requester manages a request (FR27, UC09, DEC87)", () => {
  it("TC10 edit another member's wanted request", async () => {
    const mine = await publish(owner, { title: "طلب لا يعدّله غيري" });
    const before = await wantedRow(mine.id);
    expect(
      await editWantedOutcome(db, other.identity, mine.id, {
        title: "عنوان من عضو آخر",
        expected_version: mine.version,
      }),
    ).toMatchObject({ status: 404, code: "NOT_FOUND" });
    for (const action of ["found", "close", "reopen"]) {
      expect(await act(other, mine, action)).toMatchObject({ status: 404, code: "NOT_FOUND" });
    }
    expect(await wantedRow(mine.id)).toEqual(before);
    for (const id of [randomUUID(), "not-a-uuid"]) {
      expect(
        await editWantedOutcome(db, owner.identity, id, { urgent: true, expected_version: 1 }),
      ).toMatchObject({ status: 404 });
    }
  });

  it("UC09 an edit keeps the creation time and the end; nothing changed keeps the version", async () => {
    const mine = await publish(owner);
    await resetDec87(owner.id);
    const edited = await editWantedOutcome(db, owner.identity, mine.id, {
      title: "مطلوب آلة حاسبة رسومية",
      budget_minor: 0,
      expected_version: mine.version,
    });
    expect(edited.status).toBe(200);
    expect(data(edited)).toMatchObject({
      title: "مطلوب آلة حاسبة رسومية",
      budget_minor: 0,
      version: 2,
      created_at: mine.created_at,
      expires_at: mine.expires_at,
    });
    const same = await editWantedOutcome(db, owner.identity, mine.id, {
      title: "مطلوب آلة حاسبة رسومية",
      expected_version: 2,
    });
    expect(data(same).version).toBe(2);
    expect(
      await scalar<number>(
        dbPool(),
        `select coalesce(sum(count), 0)::int from app.rate_limit_bucket
          where scope = 'DEC87:hour' and key_hash = sha256(convert_to($1::text, 'UTF8'))`,
        [owner.id],
      ),
    ).toBe(1);
    expect(
      await editWantedOutcome(db, owner.identity, mine.id, { urgent: true, expected_version: 1 }),
    ).toMatchObject({ status: 409, code: "STATE_CONFLICT" });
    expect(
      await editWantedOutcome(db, owner.identity, mine.id, {
        budget_minor: null,
        expected_version: 2,
      }),
    ).toMatchObject({ status: 200 });
    // Not active any more: no edit.
    const closed = data(await act(owner, { id: mine.id, version: 3 }, "close"));
    expect(
      await editWantedOutcome(db, owner.identity, mine.id, {
        urgent: true,
        expected_version: closed.version,
      }),
    ).toMatchObject({ status: 409, code: "STATE_CONFLICT" });
  });

  it("DEC87 30 successful edits an hour, then RATE_LIMITED", async () => {
    const mine = await publish(owner);
    await resetDec87(owner.id);
    await dbPool().query(
      `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
       values ('DEC87:hour', sha256(convert_to($1::text, 'UTF8')),
               date_bin('1 hour', now(), '2000-01-01 00:00:00+00'), $2,
               date_bin('1 hour', now(), '2000-01-01 00:00:00+00') + interval '2 days')`,
      [owner.id, WANTED_EDITS_PER_HOUR],
    );
    const refused = await editWantedOutcome(db, owner.identity, mine.id, {
      urgent: true,
      expected_version: mine.version,
    });
    expect(refused).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(await versionOf(mine.id)).toBe(mine.version);
    // A transition is not counted (DEC87).
    expect(await act(owner, mine, "found")).toMatchObject({ status: 200 });
    await resetDec87(owner.id);
  });

  it("DEC87 the transitions of each state, and a single reopening", async () => {
    let item = await publish(owner);
    const found = await act(owner, item, "found");
    expect(found.status).toBe(200);
    item = data(found);
    expect(item).toMatchObject({ status: "found", closed_reason: null, reopen_count: 0 });
    expect(item.first_closed_at).toBe(item.closed_at);
    expect(item.reopen_available_until).not.toBeNull();
    expect(await act(owner, item, "close")).toMatchObject({ status: 409, code: "STATE_CONFLICT" });
    expect(await act(owner, item, "found")).toMatchObject({ status: 409, code: "STATE_CONFLICT" });

    const firstClosedAt = item.first_closed_at;
    item = data(await act(owner, item, "reopen"));
    expect(item).toMatchObject({
      status: "active",
      reopen_count: 1,
      first_closed_at: firstClosedAt,
      closed_at: null,
      reopen_available_until: null,
    });
    item = data(await act(owner, item, "close"));
    expect(item).toMatchObject({
      status: "closed",
      closed_reason: "owner",
      first_closed_at: firstClosedAt,
      reopen_available_until: null,
    });
    expect(await act(owner, item, "reopen")).toMatchObject({
      status: 409,
      code: "STATE_CONFLICT",
    });
    expect(await act(owner, { id: item.id, version: 1 }, "reopen")).toMatchObject({
      status: 409,
      code: "STATE_CONFLICT",
    });
    expect(
      await transitionWantedOutcome(db, owner.identity, item.id, {
        action: "archive",
        expected_version: item.version,
      }),
    ).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
  });

  it("TC38 expiry at day 60, first and second reopening and day 90", async () => {
    // A moment before day 60: active, in the list.
    const word = uniqueWord();
    const early = await fixtureWanted(owner.id, { title: `قبل الانتهاء ${word}`, ageDays: 59.99 });
    expect((await searchWantedAs(db, wantedFilters({ q: word }))).cards.map((c) => c.id)).toEqual([
      early,
    ]);

    // Day 61, ended at day 60 and the worker has not run: closed, expired, everywhere.
    const id = await fixtureWanted(owner.id, { title: `منتهٍ ${word}`, ageDays: 61 });
    const stored = await wantedRow(id);
    expect(stored.status).toBe("active");
    expect((await searchWantedAs(db, wantedFilters({ q: word }))).cards.map((c) => c.id)).toEqual([
      early,
    ]);
    expect(await publicWanted(db, id, other.identity.claims)).toMatchObject({
      status: "closed",
      capabilities: { can_contact: false, disabled_reason: "context_closed" },
    });
    const closedTab = await myWanted(db, owner.identity, { status: "closed" });
    const ended = closedTab.items.find((item) => item.id === id);
    const createdAt = (stored.created_at as Date).getTime();
    const endedAt = (stored.expires_at as Date).toISOString();
    expect(ended).toMatchObject({
      status: "closed",
      closed_reason: "expired",
      first_closed_at: endedAt,
      closed_at: endedAt,
      reopen_available_until: new Date(createdAt + WANTED_LIFETIME_DAYS * DAY).toISOString(),
    });
    if (ended === undefined) throw new Error("the ended request is not in the closed tab");

    // The first reopening, at day 61: the end is day 90 (creation + 90 is before now + 30).
    const reopened = data(await act(owner, ended, "reopen"));
    expect(reopened).toMatchObject({
      status: "active",
      reopen_count: 1,
      first_closed_at: endedAt,
      created_at: new Date(createdAt).toISOString(),
      expires_at: new Date(createdAt + WANTED_LIFETIME_DAYS * DAY).toISOString(),
    });
    // The second one is refused.
    const closedAgain = data(await act(owner, reopened, "close"));
    expect(await act(owner, closedAgain, "reopen")).toMatchObject({
      status: 409,
      code: "STATE_CONFLICT",
    });

    // Closed at day 10: reopened at day 35 its end is day 65; at day 41 the window has passed.
    const inWindow = await fixtureWanted(owner.id, {
      status: "closed",
      ageDays: 35,
      firstClosedAfterDays: 10,
    });
    const window = data(await act(owner, { id: inWindow, version: 1 }, "reopen"));
    const created35 = Date.parse(window.created_at);
    // now + 30 days, and now is day 35 (to the time the test takes).
    expect(Math.abs(Date.parse(window.expires_at) - created35 - 65 * DAY)).toBeLessThan(60_000);
    const late = await fixtureWanted(owner.id, {
      status: "found",
      ageDays: 41,
      firstClosedAfterDays: 10,
    });
    expect(await act(owner, { id: late, version: 1 }, "reopen")).toMatchObject({
      status: 422,
      code: "DEADLINE_PASSED",
    });

    // After day 90: never again, even within 30 days of its first closure.
    const old = await fixtureWanted(owner.id, {
      status: "found",
      ageDays: 91,
      firstClosedAfterDays: 70,
    });
    expect(await act(owner, { id: old, version: 1 }, "reopen")).toMatchObject({
      status: 422,
      code: "DEADLINE_PASSED",
    });
    const oldTab = await myWanted(db, owner.identity, { status: "found" });
    expect(oldTab.items.find((item) => item.id === old)?.reopen_available_until).toBeNull();
  });

  it("DEC87 a reopening at 20 active requests is LIMIT_REACHED", async () => {
    const member = await newMember();
    for (let index = 0; index < WANTED_ACTIVE_MAX; index += 1) {
      await fixtureWanted(member.id);
    }
    const closed = await fixtureWanted(member.id, { status: "closed", ageDays: 1 });
    expect(await act(member, { id: closed, version: 1 }, "reopen")).toMatchObject({
      status: 422,
      code: "LIMIT_REACHED",
    });
    expect((await wantedRow(closed)).status).toBe("closed");
  });

  it("owner rule: a request hidden by moderation is FORBIDDEN for every action, and stays in «طلباتي»", async () => {
    const word = uniqueWord();
    const id = await fixtureWanted(owner.id, { title: `مخفي ${word}`, hidden: true });
    expect(
      await editWantedOutcome(db, owner.identity, id, { urgent: true, expected_version: 1 }),
    ).toMatchObject({ status: 403, code: "FORBIDDEN" });
    for (const action of ["found", "close"]) {
      expect(await act(owner, { id, version: 1 }, action)).toMatchObject({
        status: 403,
        code: "FORBIDDEN",
      });
    }
    expect(await publicWanted(db, id)).toBeNull();
    expect((await searchWantedAs(db, wantedFilters({ q: word }))).cards).toEqual([]);
    const tab = await myWanted(db, owner.identity);
    expect(tab.items.find((item) => item.id === id)).toMatchObject({ moderation_hidden: true });
    const hiddenClosed = await fixtureWanted(owner.id, { status: "closed", hidden: true });
    const closedTab = await myWanted(db, owner.identity, { status: "closed" });
    expect(
      closedTab.items.find((item) => item.id === hiddenClosed)?.reopen_available_until,
    ).toBeNull();
  });
});

describe("API042 to API044: what the public and the requester read (FR25, FR27)", () => {
  it("TC11 urgent wanted request and its state", async () => {
    const word = uniqueWord();
    const mine = await publish(owner, {
      title: `مطلوب مكيف صغير ${word}`,
      urgent: true,
      budget_minor: 40_000,
    });
    const urgent = await searchWantedAs(db, wantedFilters({ q: word, urgent: true }));
    expect(urgent.cards.map((card) => card.id)).toEqual([mine.id]);
    expect(urgent.cards[0]).toMatchObject({
      urgent: true,
      budget_minor: 40_000,
      status: "active",
      match: "exact",
    });
    expect((await searchWantedAs(db, wantedFilters({ q: word, urgent: false }))).cards).toEqual([]);
    const page = await publicWanted(db, mine.id, other.identity.claims);
    const tab = (await myWanted(db, owner.identity)).items.find((item) => item.id === mine.id);
    // The public and the owner views agree on every shared field.
    for (const field of [
      "title",
      "description",
      "budget_minor",
      "urgent",
      "status",
      "created_at",
    ] as const) {
      expect(page?.[field]).toEqual(tab?.[field]);
      expect(urgent.cards[0]?.[field]).toEqual(tab?.[field]);
    }

    const found = data(await act(owner, mine, "found"));
    expect((await searchWantedAs(db, wantedFilters({ q: word }))).cards).toEqual([]);
    expect(await publicWanted(db, mine.id, other.identity.claims)).toMatchObject({
      status: "found",
      urgent: true,
      capabilities: { can_contact: false, can_offer: false, disabled_reason: "context_closed" },
    });
    expect((await myWanted(db, owner.identity, { status: "found" })).items[0]).toMatchObject({
      id: mine.id,
      status: "found",
      version: found.version,
    });
    expect(
      (await myWanted(db, owner.identity)).items.find((item) => item.id === mine.id),
    ).toBeUndefined();
  });

  it("FR25 capabilities: the reader, the requester and the budget decide", async () => {
    const asker = await newMember();
    const none = await publish(asker, { budget_minor: null });
    const free = await publish(asker, { budget_minor: 0 });
    const priced = await publish(asker, { budget_minor: 15_000 });
    expect((await publicWanted(db, none.id))?.capabilities).toEqual({
      can_contact: false,
      can_offer: false,
      disabled_reason: "sign_in_required",
    });
    expect((await publicWanted(db, none.id, asker.identity.claims))?.capabilities).toMatchObject({
      can_contact: false,
      disabled_reason: "own_content",
    });
    expect((await publicWanted(db, none.id, other.identity.claims))?.capabilities).toEqual({
      can_contact: true,
      can_offer: false,
      disabled_reason: "no_budget",
    });
    expect((await publicWanted(db, free.id, other.identity.claims))?.capabilities).toEqual({
      can_contact: true,
      can_offer: false,
      disabled_reason: "free_item",
    });
    expect((await publicWanted(db, priced.id, other.identity.claims))?.capabilities).toEqual({
      can_contact: true,
      can_offer: true,
      disabled_reason: null,
    });
  });

  it("FR25 a requester who is suspended or awaiting deletion is not shown", async () => {
    const word = uniqueWord();
    const suspended = await newMember();
    const leaving = await newMember();
    const a = await fixtureWanted(suspended.id, { title: `موقوف ${word}` });
    const b = await fixtureWanted(leaving.id, { title: `مغادر ${word}` });
    await changeMember(suspended.id, SUSPEND);
    await changeMember(leaving.id, REQUEST_DELETION);
    expect((await searchWantedAs(db, wantedFilters({ q: word }))).cards).toEqual([]);
    expect(await publicWanted(db, a)).toBeNull();
    expect(await publicWanted(db, b)).toBeNull();
  });

  it("FR25 filters intersect, pages follow the cursor, and a bad cursor or place is refused", async () => {
    const word = uniqueWord();
    const point = await activeMeetingPoint();
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      ids.unshift(
        await fixtureWanted(owner.id, {
          title: `صفحات ${word} ${String(index)}`,
          ageDays: 3 - index,
        }),
      );
    }
    const first = await searchWantedAs(db, wantedFilters({ q: word }), null, null, 2);
    expect(first.cards.map((card) => card.id)).toEqual(ids.slice(0, 2));
    expect(first.nextCursor).not.toBeNull();
    const second = await searchWantedAs(db, wantedFilters({ q: word }), null, first.nextCursor, 2);
    expect(second.cards.map((card) => card.id)).toEqual(ids.slice(2));
    expect(second.nextCursor).toBeNull();
    await expect(
      searchWantedAs(db, wantedFilters({ q: word, urgent: true }), null, first.nextCursor, 2),
    ).rejects.toMatchObject({ code: "INVALID_CURSOR" });
    await expect(
      searchWantedAs(db, wantedFilters({ q: word }), null, "forged", 2),
    ).rejects.toMatchObject({ code: "INVALID_CURSOR" });
    // No query: no match field.
    const all = await searchWantedAs(db, wantedFilters({ category: "books_study" }), null, null, 1);
    expect(all.cards[0]).not.toHaveProperty("match");
    // An inactive meeting point is not a filter.
    await dbPool().query("update public.meeting_point set is_active = false where id = $1", [
      point,
    ]);
    try {
      await expect(searchWantedAs(db, wantedFilters({ location: point }))).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    } finally {
      await dbPool().query("update public.meeting_point set is_active = true where id = $1", [
        point,
      ]);
    }
    await expect(myWanted(db, owner.identity, { status: "sold" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("DEC77 app.wanted_list(): a member gets the same public cards as a guest", async () => {
    const word = uniqueWord();
    const id = await fixtureWanted(owner.id, { title: `قائمة ${word}` });
    const guest = await searchWantedAs(db, wantedFilters({ q: word }));
    const member = await searchWantedAs(db, wantedFilters({ q: word }), other.identity.claims);
    expect(member.cards).toEqual(guest.cards);
    expect(guest.cards.map((card) => card.id)).toEqual([id]);
  });

  it("DEC77 app.wanted_list(): a guest reads public cards only", async () => {
    const word = uniqueWord();
    const shown = await fixtureWanted(owner.id, { title: `ظاهر ${word}` });
    await fixtureWanted(owner.id, { title: `مخفي ${word}`, hidden: true });
    await fixtureWanted(owner.id, { title: `موجود ${word}`, status: "found" });
    await fixtureWanted(owner.id, { title: `منتهٍ ${word}`, ageDays: 61 });
    const page = await searchWantedAs(db, wantedFilters({ q: word }));
    expect(page.cards.map((card) => card.id)).toEqual([shown]);
    expect(Object.keys(page.cards[0] ?? {}).sort()).toEqual(
      [
        "budget_minor",
        "category",
        "created_at",
        "description",
        "id",
        "location",
        "match",
        "requester_student_badge",
        "status",
        "title",
        "urgent",
      ].sort(),
    );
  });

  it("DEC77 app.public_wanted(): a member reads the same public request as a guest, with its own capabilities", async () => {
    const id = await fixtureWanted(owner.id, { budgetMinor: 5_000 });
    const guest = await publicWanted(db, id);
    const member = await publicWanted(db, id, other.identity.claims);
    expect({ ...member, capabilities: null }).toEqual({ ...guest, capabilities: null });
    expect(member?.capabilities).toEqual({
      can_contact: true,
      can_offer: true,
      disabled_reason: null,
    });
    expect(member?.requester).toMatchObject({ id: owner.id, avatar: null, student_badge: false });
  });

  it("DEC77 app.public_wanted(): a guest reads a public request with sign_in_required and nothing of a hidden one", async () => {
    const id = await fixtureWanted(owner.id);
    expect((await publicWanted(db, id))?.capabilities.disabled_reason).toBe("sign_in_required");
    const hidden = await fixtureWanted(owner.id, { hidden: true });
    expect(await publicWanted(db, hidden)).toBeNull();
    expect(await publicWanted(db, randomUUID())).toBeNull();
    expect(await publicWanted(db, "not-a-uuid")).toBeNull();
  });

  it("DEC77 app.my_wanted(): another member's session reads only its own requests", async () => {
    const id = await fixtureWanted(owner.id);
    for (const status of ["active", "found", "closed"]) {
      const page = await myWanted(db, other.identity, { status });
      expect(page.items.find((item) => item.id === id)).toBeUndefined();
      expect(
        await scalar<number>(
          dbPool(),
          "select count(*)::int from public.wanted_request where id = any($1::uuid[]) and requester_id <> $2",
          [page.items.map((item) => item.id), other.id],
        ),
      ).toBe(0);
    }
  });

  it("DEC77 app.my_wanted(): a guest is UNAUTHENTICATED", async () => {
    await expect(myWanted(db, null)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("DEC77 app.owner_wanted(): another member's session reads no row of a request it does not own", async () => {
    const id = await fixtureWanted(owner.id);
    const rows = await db.withActor(
      other.identity.claims,
      "trace-owner-wanted",
      async (tx) => (await tx.query("select wanted_id from app.owner_wanted($1)", [id])).rows,
    );
    expect(rows).toEqual([]);
    const own = await db.withActor(
      owner.identity.claims,
      "trace-owner-wanted",
      async (tx) => (await tx.query("select wanted_id from app.owner_wanted($1)", [id])).rows,
    );
    expect(own).toEqual([{ wanted_id: id }]);
  });

  it("DEC77 app.owner_wanted(): a guest is UNAUTHENTICATED", async () => {
    const id = await fixtureWanted(owner.id);
    await expect(
      db.withActor(null, "trace-owner-wanted", (tx) =>
        tx.query("select wanted_id from app.owner_wanted($1)", [id]),
      ),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});
