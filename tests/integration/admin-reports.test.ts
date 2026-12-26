// Task 7.3 (plan/task-7.3.md, DEC112, DEC113): the report queue and the decisions, with the real
// server code (lib/admin/reports.ts) and the real database. API083 to API086, FR54, FR67, BR11,
// BR17, BR36, DEC39, SEC09, RL12, TC18, TC48, TC57, TC76, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { REPORT_REASONS_BY_TARGET } from "@souq/domain";
import {
  assignReport,
  decideReport,
  readAdminReport,
  readAdminReports,
  type AdminReportDetail,
} from "../../apps/web/lib/admin/reports.ts";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import { sendMessage, type MessagesContext } from "../../apps/web/lib/conversations/messages.ts";
import { changeDeal, createDeal } from "../../apps/web/lib/deals/deals.ts";
import { ApiError } from "../../apps/web/lib/http/errors.ts";
import { readPublicListing } from "../../apps/web/lib/listings/public.ts";
import { mediaAccess } from "../../apps/web/lib/media/access.ts";
import { readNotificationPage } from "../../apps/web/lib/notifications/list.ts";
import { sendOffer } from "../../apps/web/lib/offers/offers.ts";
import {
  createReport,
  myReportsRequest,
  readMyReport,
  readMyReports,
} from "../../apps/web/lib/reports/reports.ts";
import { createReview } from "../../apps/web/lib/reviews/reviews.ts";
import { readPublicWanted } from "../../apps/web/lib/wanted/public.ts";
import { jsonRequest } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, rolledBack, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing, readContext } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { fixtureWanted } from "./_harness/wanted.ts";
import { webDb } from "./_harness/web.ts";

const db = webDb();
const CONTACT = "contact@souqjamia1.test";

interface Member {
  id: string;
  identity: Identity;
}

const members: string[] = [];

async function newMember(name?: string): Promise<Member> {
  const member = await signUpMember(name);
  const { identity } = await memberIdentity(member);
  members.push(member.id);
  return { id: member.id, identity };
}

async function makeOwner(member: Member): Promise<void> {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.role_maintenance', 'on', true)");
    await client.query(
      `insert into public.role_grant (user_id, role, granted_by, reason)
       values ($1, 'owner', null, 'integration test owner')`,
      [member.id],
    );
    await client.query("commit");
  } finally {
    client.release();
  }
}

async function makeModerator(member: Member, owner: Member): Promise<void> {
  await dbPool().query(
    `insert into public.role_grant (user_id, role, granted_by, reason)
     values ($1, 'moderator', $2, 'integration test moderator')`,
    [member.id, owner.id],
  );
}

let sharedOwner: Member | null = null;

/** One owner for the tests that need any owner (another owner of the file's own is fine). */
async function owner(): Promise<Member> {
  if (sharedOwner === null) {
    sharedOwner = await newMember("مالك قرارات تجريبي");
    await makeOwner(sharedOwner);
  }
  return sharedOwner;
}

/** A copy of the identity whose last password entry is 10 minutes old (DEC38's window closed). */
function stale(identity: Identity): Identity {
  const old = Math.floor(Date.now() / 1000) - 600;
  return { ...identity, amr: identity.amr.map((entry) => ({ ...entry, timestamp: old })) };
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

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiError) {
      const field = error.fieldErrors[0];
      return field === undefined ? error.code : `${error.code}:${field.field}:${field.code}`;
    }
    throw error;
  }
  return "OK";
}

/** A report through API073; distinct reporters avoid the 24-hour duplicate rule. */
async function report(
  member: Member,
  body: { target_type: string; target_id: string; reason: string; details?: string },
): Promise<string> {
  const request = new Request("http://localhost:3000/api/reports", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify(body),
  });
  const result = await createReport(request, ctx(member.identity));
  return result.receipt.id;
}

/** A second report by the same member on the same target: the first moved past 24 hours. */
async function reportAgain(
  member: Member,
  first: string,
  body: { target_type: string; target_id: string; reason: string },
): Promise<string> {
  await dbPool().query(
    "update public.report set created_at = created_at - interval '25 hours' where id = $1",
    [first],
  );
  return report(member, body);
}

function open(staff: Member, id: string): Promise<AdminReportDetail> {
  return readAdminReport(ctx(staff.identity), id);
}

async function decide(
  staff: Member,
  id: string,
  decision: string,
  notice: string | null = "other",
  identity: Identity = staff.identity,
): Promise<AdminReportDetail> {
  const current = await open(staff, id);
  return decideReport(ctx(identity), id, {
    decision,
    reason: "سبب المراجع التجريبي السري",
    notice_reason: decision === "dismiss" ? null : notice,
    expected_version: current.version,
  });
}

async function statusOf(id: string): Promise<string> {
  return scalar<string>(dbPool(), "select status::text from public.report where id = $1", [id]);
}

async function accountOf(userId: string): Promise<{ status: string; until: Date | null }> {
  const result = await dbPool().query<{ status: string; suspended_until: Date | null }>(
    "select status::text, suspended_until from public.account_control where user_id = $1",
    [userId],
  );
  const row = result.rows[0];
  return { status: row?.status ?? "", until: row?.suspended_until ?? null };
}

/** Runs SQL as souq_web with the member's claims (or none) in a rolled-back transaction. */
async function sqlAs(identity: Identity | null, sql: string, params: unknown[] = []) {
  return rolledBack(async (client) => {
    await client.query("set local role souq_web");
    if (identity !== null) {
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(identity.claims),
      ]);
    }
    try {
      await client.query(sql, params);
      return "OK";
    } catch (error) {
      return (error as { message?: string }).message ?? "";
    }
  });
}

/** A seller's listing, and the buyer's conversation on it. */
async function pair(title = "إعلان قرارات تجريبي") {
  const seller = await newMember("بائع قرارات تجريبي");
  const buyer = await newMember("مشتري قرارات تجريبي");
  const listing = await fixtureListing(seller.id, { title, priceMinor: 20_000 });
  const started = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(buyer.identity),
  );
  return { seller, buyer, listing, conversation: started.conversation.id };
}

async function say(member: Member, conversation: string, body = "رسالة تجريبية"): Promise<string> {
  await dbPool().query("delete from app.rate_limit_bucket where scope like 'RL07:%'");
  const result = await sendMessage(
    jsonRequest(`/api/conversations/${conversation}/messages`, {
      client_message_id: randomUUID(),
      body,
    }),
    ctx(member.identity),
    conversation,
  );
  return result.message.id;
}

async function pendingOffer(p: { buyer: Member; conversation: string }): Promise<string> {
  const result = await sendOffer(
    jsonRequest(`/api/conversations/${p.conversation}/offers`, {
      amount_minor: 15_000,
      client_message_id: randomUUID(),
    }),
    ctx(p.buyer.identity),
    p.conversation,
  );
  return result.offer.id;
}

async function offerState(id: string): Promise<string> {
  return scalar<string>(
    dbPool(),
    "select status::text || ':' || coalesce(cancel_reason::text, '') from public.offer where id = $1",
    [id],
  );
}

async function auditCount(action: string, target: string): Promise<number> {
  return Number(
    await scalar<string>(
      dbPool(),
      "select count(*)::text from app.audit_event where action = $1 and target_id = $2",
      [action, target],
    ),
  );
}

async function notificationsOf(recipient: string, event: string): Promise<number> {
  return Number(
    await scalar<string>(
      dbPool(),
      "select count(*)::text from public.notification where recipient_id = $1 and event_type = $2",
      [recipient, event],
    ),
  );
}

afterAll(async () => {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.role_maintenance', 'on', true)");
    await client.query("delete from public.role_grant where user_id = any($1::uuid[])", [members]);
    await client.query("delete from app.admin_session where user_id = any($1::uuid[])", [members]);
    await client.query("commit");
  } finally {
    client.release();
  }
  // Every open report of this file is closed, so the local queue keeps only real ones.
  await dbPool().query(
    `update public.report set status = 'dismissed', closed_at = now(), decision = 'dismiss',
            decision_reason = 'integration test cleanup', version = version + 1,
            decided_by = coalesce($2::uuid, reporter_id)
      where reporter_id = any($1::uuid[]) and status in ('received', 'in_review')`,
    [members, sharedOwner?.id ?? null],
  );
  await dbPool().query(
    `update public.listing
        set status = 'archived', archive_reason = 'owner', archived_at = now(),
            previous_status = case when sold_at is null then 'active' else 'sold' end::public.listing_status
      where seller_id = any($1::uuid[]) and status <> 'archived'`,
    [members],
  );
  await dbPool().query(
    "update public.account_control set status = 'active', suspended_until = null where user_id = any($1::uuid[])",
    [members],
  );
  await db.end();
  await closeDb();
});

beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL12:%' or scope like 'RL06:%' or scope like 'RL07:%'
         or scope like 'DEC106:%' or scope like 'RL09:%'`,
  );
});

describe("TC57 and DEC112 d: who reviews a case", () => {
  it("TC57 a moderator cannot ban (403), on the server and in the database", async () => {
    const boss = await owner();
    const moderator = await newMember("مشرف قرارات تجريبي");
    await makeModerator(moderator, boss);
    const reporter = await newMember();
    const member = await newMember();
    const id = await report(reporter, {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
    });
    expect(await codeOf(() => decide(moderator, id, "ban"))).toBe("FORBIDDEN");
    await readAdminReports(ctx(moderator.identity), {
      status: null,
      assigned: "any",
      cursor: null,
      limit: 10,
    });
    expect(
      await sqlAs(moderator.identity, "select app.decide_report($1, 'ban', 'سبب', 'spam', 1)", [
        id,
      ]),
    ).toBe("FORBIDDEN");
    expect(await statusOf(id)).toBe("received");
  });

  it("TC57 a reviewer cannot open a case they reported or that is about them (404)", async () => {
    const reporterOwner = await newMember("مالك مبلّغ تجريبي");
    await makeOwner(reporterOwner);
    const target = await newMember();
    const mine = await report(reporterOwner, {
      target_type: "user",
      target_id: target.id,
      reason: "spam",
    });
    expect(await codeOf(() => open(reporterOwner, mine))).toBe("NOT_FOUND");
    const someone = await newMember();
    const aboutMe = await report(someone, {
      target_type: "user",
      target_id: reporterOwner.id,
      reason: "harassment",
    });
    expect(await codeOf(() => open(reporterOwner, aboutMe))).toBe("NOT_FOUND");
    const queue = await readAdminReports(ctx(reporterOwner.identity), {
      status: null,
      assigned: "any",
      cursor: null,
      limit: 50,
    });
    expect(queue.items.map((item) => item.id)).not.toContain(mine);
    expect(queue.items.map((item) => item.id)).not.toContain(aboutMe);
  });

  it("DEC112 d a case about a moderator is for the owner only: hidden and 404 for a moderator", async () => {
    const boss = await owner();
    const accused = await newMember("مشرف مبلّغ عنه تجريبي");
    const colleague = await newMember("مشرف زميل تجريبي");
    await makeModerator(accused, boss);
    await makeModerator(colleague, boss);
    const reporter = await newMember();
    const id = await report(reporter, {
      target_type: "user",
      target_id: accused.id,
      reason: "harassment",
    });
    expect(await codeOf(() => open(colleague, id))).toBe("NOT_FOUND");
    const queue = await readAdminReports(ctx(colleague.identity), {
      status: null,
      assigned: "any",
      cursor: null,
      limit: 50,
    });
    expect(queue.items.map((item) => item.id)).not.toContain(id);
    const seen = await open(boss, id);
    expect(seen.target_user_staff).toBe(true);
    const decided = await decide(boss, id, "warn", "harassment");
    expect(decided.status).toBe("actioned");
  });

  it("DEC112 d the last active owner cannot be suspended or banned", async () => {
    const lone = await newMember("مالك وحيد تجريبي");
    await makeOwner(lone);
    const actor = await newMember();
    const outcomes = await rolledBack(async (client) => {
      await client.query("select set_config('app.role_maintenance', 'on', true)");
      await client.query("delete from public.role_grant where role = 'owner' and user_id <> $1", [
        lone.id,
      ]);
      const attempt = async (action: string, days: number | null): Promise<string> => {
        await client.query("savepoint attempt");
        try {
          await client.query("select app.restrict_account($1, $2, $3, $4, 'سبب', 'other', null)", [
            actor.id,
            lone.id,
            action,
            days,
          ]);
          await client.query("release savepoint attempt");
          return "OK";
        } catch (error) {
          await client.query("rollback to savepoint attempt");
          return (error as Error).message;
        }
      };
      return [await attempt("suspend", 7), await attempt("ban", null)];
    });
    expect(outcomes).toEqual(["FORBIDDEN", "FORBIDDEN"]);
  });

  it("DEC112 d owner edit 2: «تحتاج مراجعاً آخر» counts cases nobody may review, for the owner only", async () => {
    const lone = await newMember("مالك عدّاد تجريبي");
    await makeOwner(lone);
    const boss = await owner();
    const moderator = await newMember();
    await makeModerator(moderator, boss);
    const target = await newMember();
    const id = await report(lone, { target_type: "user", target_id: target.id, reason: "spam" });
    // Each enters an admin session through the server first (committed).
    for (const staff of [lone, moderator]) {
      await readAdminReports(ctx(staff.identity), {
        status: null,
        assigned: "any",
        cursor: null,
        limit: 1,
      });
    }
    const counts = await rolledBack(async (client) => {
      await client.query("select set_config('app.role_maintenance', 'on', true)");
      await client.query("delete from public.role_grant where user_id <> $1", [lone.id]);
      await client.query("set local role souq_web");
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(lone.identity.claims),
      ]);
      const read = async () =>
        (
          await client.query<{ needs_reviewer: number | null }>(
            "select needs_reviewer from app.admin_report_counts()",
          )
        ).rows[0]?.needs_reviewer ?? null;
      const before = await read();
      await client.query("reset role");
      await client.query("delete from public.report_evidence where report_id = $1", [id]);
      await client.query("delete from public.report where id = $1", [id]);
      await client.query("set local role souq_web");
      return { before, after: await read() };
    });
    expect(counts.before).not.toBeNull();
    expect((counts.before ?? 0) - (counts.after ?? 0)).toBe(1);
    const moderatorCount = await rolledBack(async (client) => {
      await client.query("set local role souq_web");
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(moderator.identity.claims),
      ]);
      return (
        await client.query<{ needs_reviewer: number | null }>(
          "select needs_reviewer from app.admin_report_counts()",
        )
      ).rows[0]?.needs_reviewer;
    });
    expect(moderatorCount).toBeNull();
  });
});

describe("DEC112 l: the queue's order", () => {
  it("DEC112 l the open queue is oldest first, page after page; the closed queue newest closed first", async () => {
    const boss = await newMember("مالك ترتيب تجريبي");
    await makeOwner(boss);
    const member = await newMember();
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      ids.push(
        await report(await newMember(), {
          target_type: "user",
          target_id: member.id,
          reason: "spam",
        }),
      );
    }
    // Far in the past, so they come before every other open case of the local database.
    for (const [n, id] of ids.entries()) {
      await dbPool().query(
        "update public.report set created_at = now() - make_interval(days => 400 - $2::integer) where id = $1",
        [id, n],
      );
    }
    const first = await readAdminReports(
      { ...ctx(boss.identity), appSecret: TEST_APP_SECRET },
      { status: null, assigned: "any", cursor: null, limit: 2 },
    );
    expect(first.items.map((item) => item.id)).toEqual(ids.slice(0, 2));
    const second = await readAdminReports(
      { ...ctx(boss.identity), appSecret: TEST_APP_SECRET },
      { status: null, assigned: "any", cursor: first.nextCursor, limit: 2 },
    );
    expect(second.items[0]?.id).toBe(ids[2]);
    await decide(boss, ids[0] ?? "", "dismiss");
    await decide(boss, ids[1] ?? "", "dismiss");
    const closed = await readAdminReports(
      { ...ctx(boss.identity), appSecret: TEST_APP_SECRET },
      { status: "dismissed", assigned: "any", cursor: null, limit: 2 },
    );
    expect(closed.items.map((item) => item.id)).toEqual([ids[1], ids[0]]);
  });
});

describe("DEC112 e: assignment", () => {
  it("DEC112 e a moderator takes a case for themselves only; the owner assigns an allowed reviewer", async () => {
    const boss = await owner();
    const moderator = await newMember("مشرف إسناد تجريبي");
    const other = await newMember("مشرف آخر تجريبي");
    await makeModerator(moderator, boss);
    await makeModerator(other, boss);
    const reporter = await newMember();
    const member = await newMember();
    const id = await report(reporter, {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
    });
    const first = await open(moderator, id);
    expect(
      await codeOf(() =>
        assignReport(ctx(moderator.identity), id, {
          reviewer_id: other.id,
          expected_version: first.version,
        }),
      ),
    ).toBe("FORBIDDEN");
    const taken = await assignReport(ctx(moderator.identity), id, {
      reviewer_id: moderator.id,
      expected_version: first.version,
    });
    expect(taken.status).toBe("in_review");
    expect(taken.assigned_to).toBe(moderator.id);
    expect(
      await codeOf(() =>
        assignReport(ctx(boss.identity), id, {
          reviewer_id: reporter.id,
          expected_version: taken.version,
        }),
      ),
    ).toBe("VALIDATION_FAILED:reviewer_id:not_eligible");
    const moved = await assignReport(ctx(boss.identity), id, {
      reviewer_id: other.id,
      expected_version: taken.version,
    });
    expect(moved.assigned_to).toBe(other.id);
    expect(
      await codeOf(() =>
        assignReport(ctx(boss.identity), id, {
          reviewer_id: moderator.id,
          expected_version: taken.version,
        }),
      ),
    ).toBe("STATE_CONFLICT");
    expect(await auditCount("report.assigned", id)).toBe(2);
  });

  it("DEC112 e owner edit 5: a decision without assignment is accepted", async () => {
    const boss = await owner();
    const reporter = await newMember();
    const member = await newMember();
    const id = await report(reporter, {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
    });
    const decided = await decide(boss, id, "warn", "spam");
    expect(decided.assigned_to).toBeNull();
    expect(decided.status).toBe("actioned");
  });
});

describe("DEC113: a suspension of a suspended account only extends it", () => {
  it("DEC113 30 days over a 7-day suspension is accepted and replaces it; the case shows it", async () => {
    const boss = await owner();
    const member = await newMember();
    // Both reports first: a suspended member's profile is hidden, so no new report reaches it;
    // member reports are decided one by one (owner edit 1).
    const body = { target_type: "user", target_id: member.id, reason: "harassment" };
    const first = await report(await newMember(), body);
    const second = await report(await newMember(), body);
    await decide(boss, first, "suspend_7d", "harassment");
    const seven = await accountOf(member.id);
    expect(seven.status).toBe("suspended");
    const before = await open(boss, second);
    expect(before.account.state).toBe("suspended");
    expect(before.account.suspended_until).not.toBeNull();
    await decide(boss, second, "suspend_30d", "harassment");
    const thirty = await accountOf(member.id);
    expect(thirty.status).toBe("suspended");
    const daysLeft = ((thirty.until?.getTime() ?? 0) - Date.now()) / 86_400_000;
    expect(daysLeft).toBeGreaterThan(29);
    expect(daysLeft).toBeLessThanOrEqual(30);
  });

  it("DEC113 7 days over a 30-day suspension is 409 and changes nothing", async () => {
    const boss = await owner();
    const member = await newMember();
    const body = { target_type: "user", target_id: member.id, reason: "spam" };
    const first = await report(await newMember(), body);
    const second = await report(await newMember(), body);
    await decide(boss, first, "suspend_30d", "spam");
    const thirty = await accountOf(member.id);
    expect(await codeOf(() => decide(boss, second, "suspend_7d", "spam"))).toBe("STATE_CONFLICT");
    expect(await accountOf(member.id)).toEqual(thirty);
    expect(await statusOf(second)).toBe("received");
  });

  it("DEC113 a ban after a suspension is accepted for the owner; a banned account takes nothing more", async () => {
    const boss = await owner();
    const member = await newMember();
    const body = { target_type: "user", target_id: member.id, reason: "fraud" };
    const first = await report(await newMember(), body);
    const second = await report(await newMember(), body);
    const third = await report(await newMember(), body);
    await decide(boss, first, "suspend_7d", "fraud");
    await decide(boss, second, "ban", "fraud");
    expect(await accountOf(member.id)).toEqual({ status: "banned", until: null });
    expect(await codeOf(() => decide(boss, third, "suspend_30d", "fraud"))).toBe("STATE_CONFLICT");
    expect(await codeOf(() => decide(boss, third, "ban", "fraud"))).toBe("STATE_CONFLICT");
    expect((await open(boss, third)).account.state).toBe("banned");
  });
});

describe("DEC112 w owner edit 1: which reports one decision closes", () => {
  it("DEC112 w a decision on a listing closes every open report on it, each reporter told", async () => {
    const boss = await owner();
    const seller = await newMember();
    const listing = await fixtureListing(seller.id, { title: "إعلان إغلاق جماعي تجريبي" });
    const a = await newMember();
    const b = await newMember();
    const first = await report(a, { target_type: "listing", target_id: listing, reason: "fraud" });
    const second = await report(b, { target_type: "listing", target_id: listing, reason: "spam" });
    const seen = await open(boss, first);
    expect(seen.open_on_target).toBe(2);
    expect(seen.related.map((item) => item.id)).toContain(second);
    await decide(boss, first, "hide_content", "fraud");
    expect(await statusOf(first)).toBe("actioned");
    expect(await statusOf(second)).toBe("actioned");
    expect(await notificationsOf(a.id, "report.closed")).toBe(1);
    expect(await notificationsOf(b.id, "report.closed")).toBe(1);
    expect(await notificationsOf(seller.id, "moderation.content_hidden")).toBe(1);
  });

  it("DEC112 w a decision on a message closes every open report on it", async () => {
    const boss = await owner();
    const p = await pair();
    const message = await say(p.seller, p.conversation, "رسالة مخالفة تجريبية");
    const body = { target_type: "message", target_id: message, reason: "harassment" };
    const first = await report(p.buyer, body);
    const second = await reportAgain(p.buyer, first, body);
    expect(second).not.toBe(first);
    await decide(boss, second, "warn", "harassment");
    expect(await statusOf(first)).toBe("actioned");
    expect(await statusOf(second)).toBe("actioned");
  });

  it("DEC112 w owner edit 1: a member or conversation case is decided alone, the others listed", async () => {
    const boss = await owner();
    const member = await newMember();
    const a = await newMember();
    const b = await newMember();
    const first = await report(a, { target_type: "user", target_id: member.id, reason: "spam" });
    const second = await report(b, { target_type: "user", target_id: member.id, reason: "spam" });
    expect((await open(boss, first)).related.map((item) => item.id)).toContain(second);
    await decide(boss, first, "warn", "spam");
    expect(await statusOf(second)).toBe("received");

    const p = await pair();
    await say(p.seller, p.conversation);
    const body = { target_type: "conversation", target_id: p.conversation, reason: "harassment" };
    const c1 = await report(p.buyer, body);
    const c2 = await reportAgain(p.buyer, c1, body);
    await decide(boss, c2, "dismiss");
    expect(await statusOf(c2)).toBe("dismissed");
    expect(await statusOf(c1)).toBe("received");
  });
});

describe("DEC112 c and h: the decision's input", () => {
  it("DEC112 h owner edit 4: notice_reason is required, fits the type, and reaches the member's notice", async () => {
    const boss = await owner();
    const member = await newMember();
    const id = await report(await newMember(), {
      target_type: "user",
      target_id: member.id,
      reason: "harassment",
    });
    expect(await codeOf(() => decide(boss, id, "warn", null))).toBe(
      "VALIDATION_FAILED:notice_reason:required",
    );
    const unfit = (["misleading_price", "illegal_goods", "fraud", "spam"] as const).find(
      (reason) => !REPORT_REASONS_BY_TARGET.user.includes(reason),
    );
    expect(unfit).toBeDefined();
    expect(await codeOf(() => decide(boss, id, "warn", unfit ?? "other"))).toBe(
      "VALIDATION_FAILED:notice_reason:not_allowed_for_target",
    );
    const current = await open(boss, id);
    expect(
      await codeOf(() =>
        decideReport(ctx(boss.identity), id, {
          decision: "dismiss",
          reason: "سبب",
          notice_reason: "spam",
          expected_version: current.version,
        }),
      ),
    ).toBe("VALIDATION_FAILED:notice_reason:not_allowed");
    expect(await codeOf(() => decide(boss, id, "hide_content", "harassment"))).toBe(
      "VALIDATION_FAILED:decision:not_allowed_for_target",
    );
    await decide(boss, id, "warn", "harassment");
    const page = await readNotificationPage(db, member.identity, trace(), {
      cursor: null,
      limit: 10,
      appSecret: TEST_APP_SECRET,
      contactEmail: CONTACT,
    });
    const warned = page.items.find((item) => item.event_type === "moderation.warned");
    expect(warned?.text).toContain("مضايقة");
    expect(warned?.text).toContain(CONTACT);
    expect(warned?.text).not.toContain("سبب المراجع التجريبي السري");
  });

  it("STATE_CONFLICT a stale version or a closed case is 409", async () => {
    const boss = await owner();
    const member = await newMember();
    const id = await report(await newMember(), {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
    });
    const before = await open(boss, id);
    await assignReport(ctx(boss.identity), id, {
      reviewer_id: boss.id,
      expected_version: before.version,
    });
    expect(
      await codeOf(() =>
        decideReport(ctx(boss.identity), id, {
          decision: "warn",
          reason: "سبب",
          notice_reason: "spam",
          expected_version: before.version,
        }),
      ),
    ).toBe("STATE_CONFLICT");
    await decide(boss, id, "dismiss");
    expect(await codeOf(() => decide(boss, id, "warn", "spam"))).toBe("STATE_CONFLICT");
  });

  it("RL12 the 61st admin write in a minute is refused", async () => {
    const boss = await owner();
    const member = await newMember();
    const id = await report(await newMember(), {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
    });
    await dbPool().query(
      `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
       select 'RL12:minute', sha256(convert_to($1, 'UTF8')), w, 60, w + interval '2 minutes'
         from (select app.rate_limit_window_start('1 minute') as w) x
       on conflict (scope, key_hash, window_start) do update set count = 60`,
      [boss.id],
    );
    const result = await codeOf(() => decide(boss, id, "warn", "spam"));
    await dbPool().query("delete from app.rate_limit_bucket where scope like 'RL12:%'");
    expect(result).toBe("RATE_LIMITED");
    expect(await statusOf(id)).toBe("received");
  });

  it("REAUTH_REQUIRED and ADMIN_SESSION_EXPIRED stop a decision", async () => {
    const boss = await newMember("مالك جلسة تجريبي");
    await makeOwner(boss);
    const member = await newMember();
    const id = await report(await newMember(), {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
    });
    expect(await codeOf(() => decide(boss, id, "warn", "spam", stale(boss.identity)))).toBe(
      "REAUTH_REQUIRED",
    );
    await dbPool().query(
      "update app.admin_session set last_seen_at = now() - interval '31 minutes' where user_id = $1",
      [boss.id],
    );
    expect(await codeOf(() => open(boss, id))).toBe("ADMIN_SESSION_EXPIRED");
    expect(await statusOf(id)).toBe("received");
  });
});

describe("BR36 and DEC39: each decision's effect", () => {
  it("DEC39 a warning cancels nothing; a suspension cancels pending offers with account_restricted", async () => {
    const boss = await owner();
    const p = await pair();
    await say(p.seller, p.conversation);
    const offer = await pendingOffer(p);
    const warnCase = await report(await newMember(), {
      target_type: "user",
      target_id: p.buyer.id,
      reason: "spam",
    });
    await decide(boss, warnCase, "warn", "spam");
    expect(await offerState(offer)).toBe("pending:");
    expect((await accountOf(p.buyer.id)).status).toBe("active");

    const suspendCase = await report(await newMember(), {
      target_type: "user",
      target_id: p.buyer.id,
      reason: "spam",
    });
    await decide(boss, suspendCase, "suspend_7d", "spam");
    expect(await offerState(offer)).toBe("cancelled:account_restricted");
    expect(
      await scalar<boolean>(
        dbPool(),
        "select hidden_from_public from public.profile where id = $1",
        [p.buyer.id],
      ),
    ).toBe(true);
    expect(await auditCount("account.suspended", p.buyer.id)).toBe(1);
    expect(await notificationsOf(p.buyer.id, "moderation.suspended")).toBe(1);
    expect(
      Number(
        await scalar<string>(
          dbPool(),
          `select count(*)::text from app.job j
             join public.notification n on n.id = (j.payload ->> 'notification_id')::uuid
            where j.kind = 'email.send' and n.recipient_id = $1
              and n.event_type = 'moderation.suspended'`,
          [p.buyer.id],
        ),
      ),
    ).toBe(1);
    expect(
      Number(
        await scalar<string>(
          dbPool(),
          `select count(*)::text from app.job j
             join public.notification n on n.id = (j.payload ->> 'notification_id')::uuid
            where j.kind = 'email.send' and n.recipient_id = $1
              and n.event_type = 'moderation.warned'`,
          [p.buyer.id],
        ),
      ),
    ).toBe(0);
  });

  it("BR36 hiding a listing and a wanted request removes them from public reads", async () => {
    const boss = await owner();
    const seller = await newMember();
    const listing = await fixtureListing(seller.id, { title: "إعلان إخفاء تجريبي" });
    const wanted = await fixtureWanted(seller.id, { title: "طلب إخفاء تجريبي" });
    expect(await readPublicListing(readContext(db), listing)).not.toBeNull();
    const l = await report(await newMember(), {
      target_type: "listing",
      target_id: listing,
      reason: "fraud",
    });
    const w = await report(await newMember(), {
      target_type: "wanted",
      target_id: wanted,
      reason: "spam",
    });
    await decide(boss, l, "hide_content", "fraud");
    await decide(boss, w, "hide_content", "spam");
    expect(await readPublicListing(readContext(db), listing)).toBeNull();
    expect(await readPublicWanted(readContext(db), wanted)).toBeNull();
    expect((await open(boss, l)).target_now).toBe("hidden");
  });

  it("DEC115 d hiding content that is already hidden closes the case as actioned, with one notice to its owner", async () => {
    const boss = await owner();
    const second = await newMember("مالك ثانٍ تجريبي");
    await makeOwner(second);
    const seller = await newMember();
    const reporter = await newMember();
    const listing = await fixtureListing(seller.id, { title: "إعلان بلاغين تجريبي" });
    const target = { target_type: "listing", target_id: listing, reason: "fraud" };
    // The first reviewer's own report stays open when they decide the member's report.
    const own = await report(boss, target);
    const other = await report(reporter, target);
    await decide(boss, other, "hide_content", "fraud");
    expect(await statusOf(own)).toBe("received");
    expect(await notificationsOf(seller.id, "moderation.content_hidden")).toBe(1);

    const decided = await decide(second, own, "hide_content", "fraud");
    expect(decided.status).toBe("actioned");
    expect(await notificationsOf(seller.id, "moderation.content_hidden")).toBe(1);
    expect(await notificationsOf(boss.id, "report.closed")).toBeGreaterThan(0);
    expect(
      Number(
        await scalar<string>(
          dbPool(),
          "select count(*)::text from public.moderation_log where target_id = $1 and action = 'hide_content'",
          [listing],
        ),
      ),
    ).toBe(1);
  });

  it("BR36 hiding a review removes it from the profile's reviews", async () => {
    const boss = await owner();
    const p = await pair();
    const request = new Request("http://localhost:3000/api/deals", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({ conversation_id: p.conversation }),
    });
    const created = (await createDeal(request, ctx(p.seller.identity))).deal;
    await changeDeal(
      jsonRequest(`/api/deals/${created.id}/confirm`, { expected_version: created.version }),
      ctx(p.buyer.identity),
      created.id,
      "confirm",
    );
    async function review(member: Member, rating: number, comment: string) {
      const r = new Request(`http://localhost:3000/api/deals/${created.id}/reviews`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
        body: JSON.stringify({ rating, comment }),
      });
      return (await createReview(r, ctx(member.identity), created.id)).review.id;
    }
    await review(p.buyer, 4, "بائع جيد");
    const bySeller = await review(p.seller, 1, "تعليق مسيء تجريبي");
    const id = await report(p.buyer, {
      target_type: "review",
      target_id: bySeller,
      reason: "inappropriate_content",
    });
    await decide(boss, id, "hide_content", "inappropriate_content");
    expect(
      await scalar<boolean>(
        dbPool(),
        "select moderation_hidden_at is not null from public.review where id = $1",
        [bySeller],
      ),
    ).toBe(true);
    expect(
      Number(
        await scalar<string>(
          dbPool(),
          "select count(*)::text from app.profile_reviews($1, null, null, 50) where review_id = $2",
          [p.buyer.id, bySeller],
        ),
      ),
    ).toBe(0);
  });

  it("BR17 the audit has the action only: no reason text, no member text", async () => {
    const boss = await owner();
    const member = await newMember();
    const id = await report(await newMember(), {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
      details: "تفاصيل المبلّغ السرية",
    });
    await decide(boss, id, "warn", "spam");
    const rows = await dbPool().query<{ action: string; metadata_minimal: unknown }>(
      "select action, metadata_minimal from app.audit_event where target_id = $1 order by occurred_at",
      [id],
    );
    expect(rows.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(["report.case_viewed", "report.decided"]),
    );
    const text = JSON.stringify(rows.rows);
    expect(text).not.toContain("سبب المراجع التجريبي السري");
    expect(text).not.toContain("تفاصيل المبلّغ السرية");
  });
});

describe("TC76: what the reporter and the reported member read", () => {
  it("TC76 the reporter reads the outcome, never the reviewer or the reviewer's reason", async () => {
    const boss = await owner();
    const reporter = await newMember();
    const member = await newMember();
    const id = await report(reporter, {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
    });
    await decide(boss, id, "warn", "spam");
    const mine = await readMyReport(ctx(reporter.identity), id);
    const list = await readMyReports(
      { ...ctx(reporter.identity), appSecret: TEST_APP_SECRET },
      myReportsRequest(new URLSearchParams()),
    );
    const text = JSON.stringify([mine, list.items.find((item) => item.id === id)]);
    expect(mine.status).toBe("closed");
    expect(mine.outcome).toBe("action_taken");
    expect(text).not.toContain(boss.id);
    expect(text).not.toContain("سبب المراجع التجريبي السري");
    expect(text).not.toContain("warn");
    expect(await notificationsOf(member.id, "report.closed")).toBe(0);
  });

  it("TC57 a case's staff cannot reach an image outside that case's evidence (404)", async () => {
    const boss = await owner();
    const member = await newMember();
    const id = await report(await newMember(), {
      target_type: "user",
      target_id: member.id,
      reason: "spam",
    });
    const request = jsonRequest(`/api/media/${randomUUID()}/access`, { report_id: id });
    expect(
      await codeOf(() => mediaAccess(request, randomUUID(), ctx(boss.identity) as never)),
    ).toBe("NOT_FOUND");
  });
});

describe("DEC77: the new read functions", () => {
  const reads: [string, string][] = [
    ["app.admin_reports", "select report_id from app.admin_reports(null, 'any', null, null, 10)"],
    ["app.admin_report_counts", "select open_count from app.admin_report_counts()"],
    ["app.admin_report", `select report_id from app.admin_report('${randomUUID()}')`],
    [
      "app.admin_report_evidence",
      `select evidence_id from app.admin_report_evidence('${randomUUID()}')`,
    ],
    [
      "app.admin_report_related",
      `select report_id from app.admin_report_related('${randomUUID()}')`,
    ],
    [
      "app.admin_report_reviewers",
      `select user_id from app.admin_report_reviewers('${randomUUID()}')`,
    ],
  ];

  async function thirdParty(name: string): Promise<string> {
    const member = await newMember();
    const sql = reads.find(([key]) => key === name)?.[1] ?? "";
    return sqlAs(member.identity, sql);
  }

  async function guest(name: string): Promise<string> {
    const sql = reads.find(([key]) => key === name)?.[1] ?? "";
    return sqlAs(null, sql);
  }

  it("DEC77 app.admin_reports(): a third party without a role is FORBIDDEN", async () => {
    expect(await thirdParty("app.admin_reports")).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_reports(): a guest is UNAUTHENTICATED", async () => {
    expect(await guest("app.admin_reports")).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_report_counts(): a third party without a role is FORBIDDEN", async () => {
    expect(await thirdParty("app.admin_report_counts")).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_report_counts(): a guest is UNAUTHENTICATED", async () => {
    expect(await guest("app.admin_report_counts")).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_report(): a third party without a role is FORBIDDEN", async () => {
    expect(await thirdParty("app.admin_report")).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_report(): a guest is UNAUTHENTICATED", async () => {
    expect(await guest("app.admin_report")).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_report_evidence(): a third party without a role is FORBIDDEN", async () => {
    expect(await thirdParty("app.admin_report_evidence")).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_report_evidence(): a guest is UNAUTHENTICATED", async () => {
    expect(await guest("app.admin_report_evidence")).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_report_related(): a third party without a role is FORBIDDEN", async () => {
    expect(await thirdParty("app.admin_report_related")).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_report_related(): a guest is UNAUTHENTICATED", async () => {
    expect(await guest("app.admin_report_related")).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_report_reviewers(): a third party without the owner role is FORBIDDEN", async () => {
    expect(await thirdParty("app.admin_report_reviewers")).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_report_reviewers(): a guest is UNAUTHENTICATED", async () => {
    expect(await guest("app.admin_report_reviewers")).toBe("UNAUTHENTICATED");
  });
});
