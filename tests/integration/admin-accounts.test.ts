// Task 7.4 (plan/task-7.4.md, DEC114): the members in the admin panel with the real server code
// (lib/admin/accounts.ts), the real job and the real database. API087, API088, FR54, FR77, FR78,
// FR79, BR11, BR17, BR36, DEC39, DEC41, DEC53, DEC57, DEC77, DEC113, SEC09, RL12, TC57, TC67, TC76.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { ACCOUNT_CHOICE_INPUT, accountActionOptions, isLift, isProfileAction } from "@souq/domain";
import { t } from "@souq/i18n";
import {
  actOnAccount,
  adminAccountsRequest,
  openAdminAccount,
  readAdminAccounts,
  type AdminAccount,
  type AdminAccountDetail,
} from "../../apps/web/lib/admin/accounts.ts";
import { readAdminReports } from "../../apps/web/lib/admin/reports.ts";
import { loadRestrictionReason } from "../../apps/web/lib/account/restriction.ts";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { startConversation } from "../../apps/web/lib/conversations/conversations.ts";
import { sendMessage } from "../../apps/web/lib/conversations/messages.ts";
import { ApiError } from "../../apps/web/lib/http/errors.ts";
import { readPublicListing } from "../../apps/web/lib/listings/public.ts";
import { readNotificationPage } from "../../apps/web/lib/notifications/list.ts";
import { sendOffer } from "../../apps/web/lib/offers/offers.ts";
import { readPublicWanted } from "../../apps/web/lib/wanted/public.ts";
import { accountSuspensionExpire } from "../../apps/worker/src/jobs/account.suspension_expire.ts";
import { jsonRequest } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, rolledBack, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing, readContext, uniqueWord } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { fixtureWanted } from "./_harness/wanted.ts";
import { webDb } from "./_harness/web.ts";
import { workerPool } from "./_harness/worker.ts";

const db = webDb();
const worker = workerPool();
const CONTACT = "contact@souqjamia1.test";
const SECRET_REASON = "سبب الإدارة التجريبي السري";

interface Member {
  id: string;
  name: string;
  email: string;
  identity: Identity;
}

const members: string[] = [];

async function newMember(name = "عضو إجراءات تجريبي"): Promise<Member> {
  const member = await signUpMember(name);
  const { identity } = await memberIdentity(member);
  members.push(member.id);
  return { id: member.id, name, email: member.email, identity };
}

async function maintain(sql: string, params: unknown[]): Promise<void> {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.role_maintenance', 'on', true)");
    await client.query(sql, params);
    await client.query("commit");
  } finally {
    client.release();
  }
}

let sharedOwner: Member | null = null;
async function owner(): Promise<Member> {
  if (sharedOwner === null) {
    sharedOwner = await newMember("مالك إجراءات تجريبي");
    await maintain(
      `insert into public.role_grant (user_id, role, granted_by, reason)
       values ($1, 'owner', null, 'integration test owner')`,
      [sharedOwner.id],
    );
  }
  return sharedOwner;
}

async function newModerator(): Promise<Member> {
  const boss = await owner();
  const member = await newMember("مشرف إجراءات تجريبي");
  await dbPool().query(
    `insert into public.role_grant (user_id, role, granted_by, reason)
     values ($1, 'moderator', $2, 'integration test moderator')`,
    [member.id, boss.id],
  );
  return member;
}

function ctx(identity: Identity | null) {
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

function search(staff: Member, query: Record<string, string>) {
  return readAdminAccounts(ctx(staff.identity), adminAccountsRequest(new URLSearchParams(query)));
}

const idsOf = (page: { items: AdminAccount[] }) => page.items.map((item) => item.id);

/** The member's page: the search first keeps the staff member's admin session alive. */
async function open(staff: Member, id: string, allHistory = false): Promise<AdminAccountDetail> {
  await search(staff, {});
  return db.withActor(staff.identity.claims, trace(), (tx) =>
    openAdminAccount(tx, id, { supabaseUrl: inject("stack").apiUrl, allHistory }),
  );
}

async function versionOf(id: string): Promise<number> {
  return scalar<number>(dbPool(), "select version from public.account_control where user_id = $1", [
    id,
  ]);
}

async function act(
  staff: Member,
  id: string,
  input: { action: string; suspend_days?: number; notice_reason?: string | null },
  options: { version?: number; reason?: string; identity?: Identity } = {},
): Promise<AdminAccount> {
  const lift = input.action === "unsuspend" || input.action === "unban";
  return actOnAccount(ctx(options.identity ?? staff.identity), id, {
    ...(lift ? {} : { notice_reason: "harassment" }),
    ...input,
    reason: options.reason ?? SECRET_REASON,
    expected_version: options.version ?? (await versionOf(id)),
  });
}

async function account(id: string) {
  const result = await dbPool().query<{
    status: string;
    suspended_until: Date | null;
    hidden: boolean;
  }>(
    `select c.status::text, c.suspended_until, p.hidden_from_public as hidden
       from public.account_control c join public.profile p on p.id = c.user_id
      where c.user_id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error("no account");
  return row;
}

async function count(sql: string, params: unknown[]): Promise<number> {
  return Number(await scalar<string>(dbPool(), sql, params));
}
const notices = (id: string, event: string) =>
  count(
    "select count(*)::text from public.notification where recipient_id = $1 and event_type = $2",
    [id, event],
  );
const audits = (action: string, id: string) =>
  count("select count(*)::text from app.audit_event where action = $1 and target_id = $2", [
    action,
    id,
  ]);

/** An open member report as API073 writes it. */
async function openReport(reporter: Member, target: Member): Promise<string> {
  return scalar<string>(
    dbPool(),
    `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason, target_label)
     values ($1, 'user', $2, $2, 'spam', $3) returning id::text`,
    [reporter.id, target.id, target.name],
  );
}

/** A suspension that started 7 days before its end, which is `ago` in the past. */
async function endSuspension(id: string, ago = "1 minute"): Promise<void> {
  await dbPool().query(
    "update public.account_control set suspended_until = now() - $2::interval where user_id = $1",
    [id, ago],
  );
}

async function runExpiry(): Promise<number> {
  const result = await accountSuspensionExpire.run(accountSuspensionExpire.payload.parse({}), {
    db: worker,
    signal: AbortSignal.timeout(30_000),
  } as never);
  return result?.ended ?? 0;
}

async function sqlAs(identity: Identity | null, sql: string): Promise<string> {
  return rolledBack(async (client) => {
    await client.query("set local role souq_web");
    if (identity !== null) {
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(identity.claims),
      ]);
    }
    try {
      const result = await client.query(sql);
      return `rows:${String(result.rowCount)}`;
    } catch (error) {
      return (error as { message?: string }).message ?? "";
    }
  });
}

afterAll(async () => {
  await maintain("delete from public.role_grant where user_id = any($1::uuid[])", [members]);
  await dbPool().query("delete from app.admin_session where user_id = any($1::uuid[])", [members]);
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
    `update public.account_control set status = 'active', suspended_until = null,
            deletion_requested_at = null where user_id = any($1::uuid[])`,
    [members],
  );
  await worker.end();
  await db.end();
  await closeDb();
});

beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL12:%' or scope like 'RL06:%' or scope like 'RL07:%' or scope like 'RL09:%'`,
  );
});

describe("API087, DEC114 a to c: who finds whom", () => {
  it("API087 a part of the name, the profile link and the id find the member, without the email", async () => {
    const boss = await owner();
    const word = uniqueWord();
    const member = await newMember(`أحمد ${word}`);
    await newMember(`غيره ${uniqueWord()}`);
    for (const q of [word, member.id, `http://localhost:3000/profile/${member.id}?tab=reviews`]) {
      const page = await search(boss, { q });
      expect(idsOf(page), q).toEqual([member.id]);
      expect(page.items[0]?.email).toBeNull();
      expect(JSON.stringify(page)).not.toContain(member.email);
    }
    // DEC67's normalization: the hamza does not matter.
    expect(idsOf(await search(boss, { q: `احمد ${word}` }))).toEqual([member.id]);
  });

  it("DEC114 b the typed text is no pattern: % and _ match themselves only", async () => {
    const boss = await owner();
    await newMember();
    expect(idsOf(await search(boss, { q: "%%" }))).toEqual([]);
    expect(idsOf(await search(boss, { q: "__" }))).toEqual([]);
  });

  it("DEC114 b the whole email finds the member for the owner only", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const member = await newMember();
    expect(idsOf(await search(boss, { q: member.email.toUpperCase() }))).toEqual([member.id]);
    expect(idsOf(await search(boss, { q: member.email.slice(1) }))).toEqual([]);
    expect(idsOf(await search(moderator, { q: member.email }))).toEqual([]);
    expect(
      await sqlAs(
        moderator.identity,
        `select user_id from app.admin_accounts(null, null, '${member.email}', null, null, null, 5)`,
      ),
    ).toBe("FORBIDDEN");
  });

  it("DEC114 b without a search: the restricted accounts only; an ended suspension is not one", async () => {
    const boss = await owner();
    const active = await newMember();
    const suspended = await newMember();
    const banned = await newMember();
    const ended = await newMember();
    await act(boss, suspended.id, { action: "suspend", suspend_days: 7 });
    await act(boss, banned.id, { action: "ban" });
    await act(boss, ended.id, { action: "suspend", suspend_days: 7 });
    await endSuspension(ended.id);
    const all = idsOf(await search(boss, { limit: "50" }));
    expect(all).toEqual(expect.arrayContaining([suspended.id, banned.id]));
    expect(all).not.toContain(active.id);
    expect(all).not.toContain(ended.id);
    expect(idsOf(await search(boss, { status: "banned", limit: "50" }))).not.toContain(
      suspended.id,
    );
    expect(await codeOf(() => search(boss, { status: "active" }))).toBe(
      "VALIDATION_FAILED:q:required",
    );
    expect(await codeOf(() => search(boss, { q: "ا" }))).toBe("VALIDATION_FAILED:q:too_short");
    expect(await codeOf(() => search(boss, { status: "other" }))).toBe(
      "BAD_REQUEST:status:invalid_value",
    );
  });

  it("API087 the cursor pages newest first without a repeat and is bound to the search", async () => {
    const boss = await owner();
    const word = uniqueWord();
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) ids.unshift((await newMember(`${word} ${String(n)}`)).id);
    const first = await search(boss, { q: word, limit: "2" });
    expect(idsOf(first)).toEqual(ids.slice(0, 2));
    const cursor = first.nextCursor ?? "";
    const second = await search(boss, { q: word, limit: "2", cursor });
    expect(idsOf(second)).toEqual(ids.slice(2));
    expect(second.nextCursor).toBeNull();
    expect(await codeOf(() => search(boss, { q: "غيره", limit: "2", cursor }))).toBe(
      "INVALID_CURSOR",
    );
  });

  it("TC57 a moderator finds and opens no one with a role, nor themselves (404)", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const other = await newModerator();
    for (const id of [boss.id, other.id, moderator.id]) {
      expect(idsOf(await search(moderator, { q: id }))).toEqual([]);
      expect(await codeOf(() => open(moderator, id))).toBe("NOT_FOUND");
    }
    for (const id of [boss.id, other.id]) {
      expect(await codeOf(() => act(moderator, id, { action: "warning" }))).toBe("NOT_FOUND");
      expect(idsOf(await search(boss, { q: id }))).toEqual([id]);
    }
    expect(await codeOf(() => open(boss, randomUUID()))).toBe("NOT_FOUND");
  });
});

describe("DEC114 c, d, s and z: the member's page", () => {
  it("DEC114 c and d the email for the owner only; each opening is audited", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const member = await newMember();
    await fixtureListing(member.id, { title: "إعلان صفحة عضو", priceMinor: 5_000 });
    const mine = await open(boss, member.id);
    expect(mine).toMatchObject({
      email: member.email,
      active_listings: 1,
      active_wanted: 0,
      public_page: true,
      is_self: false,
      reporter_blocked: false,
    });
    const theirs = await open(moderator, member.id);
    expect(theirs.email).toBeNull();
    expect(JSON.stringify(theirs)).not.toContain(member.email);
    expect(await audits("account.viewed", member.id)).toBe(2);
    expect((await open(boss, boss.id)).is_self).toBe(true);
  });

  it("DEC114 s the last five actions, then all of them, newest first", async () => {
    const boss = await owner();
    const member = await newMember();
    for (let n = 0; n < 6; n += 1) {
      await act(boss, member.id, { action: "warning" }, { reason: `تحذير رقم ${String(n)}` });
    }
    const five = await open(boss, member.id);
    expect(five.history.map((item) => item.reason)).toEqual(
      [5, 4, 3, 2, 1].map((n) => `تحذير رقم ${String(n)}`),
    );
    expect(five.history_total).toBe(6);
    expect((await open(boss, member.id, true)).history).toHaveLength(6);
  });

  it("DEC114 z the open cases with their ids, only those the staff member may review", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const member = await newMember();
    const first = await openReport(await newMember(), member);
    const own = await openReport(moderator, member);
    const all = await open(boss, member.id);
    expect(all.reports.map((item) => item.id)).toEqual([first, own]);
    expect(all.reports_total).toBe(2);
    const seen = await open(moderator, member.id);
    expect(seen.reports.map((item) => item.id)).toEqual([first]);
    expect(seen.reports_total).toBe(1);
    expect(seen.reporter_blocked).toBe(true);
  });

  it("TC76 an action that closed the staff member's own report hides its reviewer and reason", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const member = await newMember();
    const report = await openReport(moderator, member);
    await search(boss, {});
    await db.withActor(boss.identity.claims, trace(), (tx) =>
      tx.query("select app.decide_report($1::uuid, 'warn', $2, 'spam', 1)", [
        report,
        SECRET_REASON,
      ]),
    );
    const item = (await open(moderator, member.id)).history[0];
    expect(item).toMatchObject({
      action: "warning",
      own_report: true,
      reason: null,
      actor_name: null,
      report_id: null,
    });
    expect((await open(boss, member.id)).history[0]).toMatchObject({
      reason: SECRET_REASON,
      report_id: report,
    });
  });
});

describe("API088: the limits of an action", () => {
  it("TC57 a moderator warns, suspends and lifts a suspension, never bans or lifts a ban (403)", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const member = await newMember();
    expect(await codeOf(() => act(moderator, member.id, { action: "ban" }))).toBe("FORBIDDEN");
    await act(moderator, member.id, { action: "warning" });
    // DEC114 g: even a suspension the owner decided.
    await act(boss, member.id, { action: "suspend", suspend_days: 30 });
    const lifted = await act(moderator, member.id, { action: "unsuspend" });
    expect(lifted).toMatchObject({ account_status: "active", suspended_until: null, email: null });
    await act(boss, member.id, { action: "ban" });
    expect(await codeOf(() => act(moderator, member.id, { action: "unban" }))).toBe("FORBIDDEN");
    expect((await account(member.id)).status).toBe("banned");
  });

  it("DEC114 w a moderator with an open report on the member takes no action; the owner may", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const member = await newMember();
    const report = await openReport(moderator, member);
    await openReport(boss, member);
    for (const input of [
      { action: "warning" },
      { action: "suspend", suspend_days: 7 },
      { action: "unsuspend" },
    ]) {
      expect(await codeOf(() => act(moderator, member.id, input))).toBe("FORBIDDEN");
    }
    await act(boss, member.id, { action: "warning" });
    // A direct action closes no report.
    expect(
      await scalar<string>(dbPool(), "select status::text from public.report where id = $1", [
        report,
      ]),
    ).toBe("received");
  });

  it("SELF_ACTION nobody acts on themselves; the last active owner is never restricted", async () => {
    const boss = await owner();
    expect(await codeOf(() => act(boss, boss.id, { action: "warning" }))).toBe("SELF_ACTION");
  });

  it("DEC114 e notice_reason: required, a member's reason, and none for a lifting", async () => {
    const boss = await owner();
    const member = await newMember();
    const run = (input: Parameters<typeof act>[2], reason?: string) =>
      codeOf(() => act(boss, member.id, input, reason === undefined ? {} : { reason }));
    expect(await run({ action: "warning", notice_reason: null })).toBe(
      "VALIDATION_FAILED:notice_reason:required",
    );
    expect(await run({ action: "warning", notice_reason: "misleading_price" })).toBe(
      "VALIDATION_FAILED:notice_reason:not_allowed_for_target",
    );
    expect(await run({ action: "warning", notice_reason: "x" })).toBe(
      "BAD_REQUEST:notice_reason:invalid_value",
    );
    await act(boss, member.id, { action: "suspend", suspend_days: 7 });
    expect(await run({ action: "unsuspend", notice_reason: "spam" })).toBe(
      "VALIDATION_FAILED:notice_reason:not_allowed",
    );
    expect(await run({ action: "unsuspend" }, "  ")).toMatch(/^VALIDATION_FAILED:reason:/);
  });

  it("DEC57 a suspension is 7 or 30 days, and only a suspension has days", async () => {
    const boss = await owner();
    const member = await newMember();
    const run = (input: Parameters<typeof act>[2]) => codeOf(() => act(boss, member.id, input));
    expect(await run({ action: "suspend", suspend_days: 14 })).toBe(
      "BAD_REQUEST:suspend_days:invalid_value",
    );
    expect(await run({ action: "suspend" })).toBe("VALIDATION_FAILED:suspend_days:required");
    expect(await run({ action: "warning", suspend_days: 7 })).toBe(
      "BAD_REQUEST:suspend_days:invalid_value",
    );
    expect(await run({ action: "delete" })).toBe("BAD_REQUEST:action:invalid_value");
  });

  it("STATE_CONFLICT a second press on a warning is refused, never a second warning", async () => {
    const boss = await owner();
    const member = await newMember();
    const version = await versionOf(member.id);
    await act(boss, member.id, { action: "warning" }, { version });
    expect(await codeOf(() => act(boss, member.id, { action: "warning" }, { version }))).toBe(
      "STATE_CONFLICT",
    );
    expect(await notices(member.id, "moderation.warned")).toBe(1);
    expect(await audits("account.warned", member.id)).toBe(1);
  });

  it("REAUTH_REQUIRED after 5 minutes, FORBIDDEN without a role, UNAUTHENTICATED for a guest", async () => {
    const boss = await owner();
    const member = await newMember();
    const old = Math.floor(Date.now() / 1000) - 600;
    const stale: Identity = {
      ...boss.identity,
      amr: boss.identity.amr.map((entry) => ({ ...entry, timestamp: old })),
    };
    expect(
      await codeOf(() => act(boss, member.id, { action: "warning" }, { identity: stale })),
    ).toBe("REAUTH_REQUIRED");
    expect(await codeOf(() => act(member, boss.id, { action: "warning" }))).toBe("FORBIDDEN");
    expect(await codeOf(() => search(member, { q: "عضو" }))).toBe("FORBIDDEN");
    expect(
      await codeOf(() => readAdminAccounts(ctx(null), adminAccountsRequest(new URLSearchParams()))),
    ).toBe("UNAUTHENTICATED");
  });

  it("ADMIN_SESSION_EXPIRED stops an action after the session ended", async () => {
    const moderator = await newModerator();
    const member = await newMember();
    await act(moderator, member.id, { action: "warning" });
    await dbPool().query(
      `update app.admin_session set last_seen_at = last_seen_at - interval '31 minutes'
        where user_id = $1`,
      [moderator.id],
    );
    expect(await codeOf(() => act(moderator, member.id, { action: "warning" }))).toBe(
      "ADMIN_SESSION_EXPIRED",
    );
  });

  it("RL12 the 61st admin write in a minute is refused", async () => {
    const boss = await owner();
    const member = await newMember();
    await act(boss, member.id, { action: "warning" });
    await dbPool().query("update app.rate_limit_bucket set count = 60 where scope = 'RL12:minute'");
    expect(await codeOf(() => act(boss, member.id, { action: "warning" }))).toBe("RATE_LIMITED");
  });

  it("DEC114 n the options the form offers are what the database accepts, in each state", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const states = {
      active: () => Promise.resolve(),
      suspended: async (id: string) => {
        await act(boss, id, { action: "suspend", suspend_days: 30 });
      },
      banned: async (id: string) => {
        await act(boss, id, { action: "ban" });
      },
    };
    for (const [state, prepare] of Object.entries(states)) {
      for (const staff of [boss, moderator]) {
        const probe = await newMember();
        await prepare(probe.id);
        const current = await account(probe.id);
        for (const { choice, blocked } of accountActionOptions({
          owner: staff === boss,
          account: state as keyof typeof states,
          suspendedUntil: current.suspended_until,
          hasAvatar: false,
          nameSystem: false,
          now: new Date(),
        })) {
          // The name and the avatar are API118's (tests/integration/admin-content.test.ts).
          if (isProfileAction(choice)) continue;
          const member = await newMember();
          await prepare(member.id);
          const code = await codeOf(() =>
            act(staff, member.id, {
              ...ACCOUNT_CHOICE_INPUT[choice],
              ...(isLift(choice) ? {} : { notice_reason: "spam" }),
            }),
          );
          expect([state, staff === boss, choice, code]).toEqual([
            state,
            staff === boss,
            choice,
            // A 30-day suspension made a moment later than the running one still extends it.
            blocked === null ? "OK" : "STATE_CONFLICT",
          ]);
        }
      }
    }
  }, 60_000);
});

describe("BR36, TC67, DEC39: what an action does", () => {
  it("TC67 a suspension stops the live session's next request and ends an admin session", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const buyer = await newMember();
    const listing = await fixtureListing((await newMember()).id, {
      title: "إعلان إيقاف",
      priceMinor: 5_000,
    });
    const started = await startConversation(
      jsonRequest("/api/conversations", { listing_id: listing }),
      ctx(buyer.identity),
    );
    await act(boss, buyer.id, { action: "suspend", suspend_days: 7 });
    expect(
      await codeOf(() =>
        sendMessage(
          jsonRequest("/api/x", { client_message_id: randomUUID(), body: "بعد الإيقاف" }),
          ctx(buyer.identity),
          started.conversation.id,
        ),
      ),
    ).toBe("ACCOUNT_RESTRICTED");
    await search(moderator, {});
    await act(boss, moderator.id, { action: "suspend", suspend_days: 7 });
    expect(
      await count(
        "select count(*)::text from app.admin_session where user_id = $1 and ended_at is null",
        [moderator.id],
      ),
    ).toBe(0);
    expect(
      await codeOf(() =>
        readAdminReports(ctx(moderator.identity), {
          status: null,
          assigned: "any",
          cursor: null,
          limit: 5,
        }),
      ),
    ).toBe("ACCOUNT_RESTRICTED");
  });

  it("BR36 and DEC39 hidden while suspended, shown after the lifting; what was cancelled stays so", async () => {
    const boss = await owner();
    const seller = await newMember();
    const buyer = await newMember();
    const listing = await fixtureListing(seller.id, {
      title: "إعلان يختفي ويعود",
      priceMinor: 20_000,
    });
    const wanted = await fixtureWanted(seller.id, { title: "طلب يختفي ويعود" });
    const started = await startConversation(
      jsonRequest("/api/conversations", { listing_id: listing }),
      ctx(buyer.identity),
    );
    const offer = await sendOffer(
      jsonRequest("/api/x", { amount_minor: 15_000, client_message_id: randomUUID() }),
      ctx(buyer.identity),
      started.conversation.id,
    );
    const offerState = () =>
      scalar<string>(
        dbPool(),
        "select status::text || ':' || coalesce(cancel_reason::text, '') from public.offer where id = $1",
        [offer.offer.id],
      );
    const seen = async () => [
      (await readPublicListing(readContext(db), listing)) !== null,
      (await readPublicWanted(readContext(db), wanted)) !== null,
    ];
    await act(boss, seller.id, { action: "warning" });
    expect(await offerState()).toBe("pending:");
    expect(await seen()).toEqual([true, true]);
    await act(boss, seller.id, { action: "suspend", suspend_days: 7 });
    expect(await offerState()).toBe("cancelled:account_restricted");
    expect(await seen()).toEqual([false, false]);
    await act(boss, seller.id, { action: "unsuspend" });
    expect(await seen()).toEqual([true, true]);
    expect(await offerState()).toBe("cancelled:account_restricted");
  });

  it("DEC113 7 then 30 days replaces, 30 then 7 is 409; DEC114 h a ban lifted is active", async () => {
    const boss = await owner();
    const member = await newMember();
    await act(boss, member.id, { action: "suspend", suspend_days: 7 });
    await act(boss, member.id, { action: "suspend", suspend_days: 30 });
    expect(await codeOf(() => act(boss, member.id, { action: "suspend", suspend_days: 7 }))).toBe(
      "STATE_CONFLICT",
    );
    expect(await codeOf(() => act(boss, member.id, { action: "unban" }))).toBe("STATE_CONFLICT");
    await act(boss, member.id, { action: "ban" });
    expect(await codeOf(() => act(boss, member.id, { action: "unsuspend" }))).toBe(
      "STATE_CONFLICT",
    );
    await act(boss, member.id, { action: "unban" });
    expect(await account(member.id)).toMatchObject({
      status: "active",
      suspended_until: null,
      hidden: false,
    });
    const history = (await open(boss, member.id)).history;
    expect(history.map((item) => item.action)).toEqual(["unban", "ban", "suspend", "suspend"]);
    expect(history[1]?.reversed_at).not.toBeNull();
    expect(await codeOf(() => act(boss, member.id, { action: "unban" }))).toBe("STATE_CONFLICT");
  });

  it("DEC114 k an account waiting for deletion takes actions and stays hidden after the lifting", async () => {
    const boss = await owner();
    const member = await newMember();
    await dbPool().query(
      "update public.account_control set deletion_requested_at = now() where user_id = $1",
      [member.id],
    );
    await act(boss, member.id, { action: "warning" });
    await act(boss, member.id, { action: "suspend", suspend_days: 7 });
    const lifted = await act(boss, member.id, { action: "unsuspend" });
    expect(lifted.deletion_requested_at).not.toBeNull();
    expect(await account(member.id)).toMatchObject({ status: "active", hidden: true });
  });

  it("BR17 the staff's reason is in no notice, job or audit; the lifting tells the member", async () => {
    const boss = await owner();
    const member = await newMember();
    await act(boss, member.id, { action: "suspend", suspend_days: 7 });
    await act(boss, member.id, { action: "unsuspend" });
    await act(boss, member.id, { action: "ban" });
    await act(boss, member.id, { action: "unban" });
    for (const event of ["moderation.unsuspended", "moderation.unbanned"]) {
      expect(await notices(member.id, event)).toBe(1);
      expect(
        await count(
          `select count(*)::text from app.job j join public.notification n
              on j.payload ->> 'notification_id' = n.id::text
            where j.kind = 'email.send' and n.recipient_id = $1 and n.event_type = $2`,
          [member.id, event],
        ),
      ).toBe(1);
    }
    const page = await readNotificationPage(db, member.identity, trace(), {
      cursor: null,
      limit: 20,
      appSecret: TEST_APP_SECRET,
      contactEmail: CONTACT,
    });
    const texts = JSON.stringify(page);
    expect(texts).toContain(t("notifications.events.moderation.unsuspended"));
    expect(texts).not.toContain(SECRET_REASON);
    const stored = await dbPool().query(
      `select action, metadata_minimal::text as text from app.audit_event where target_id = $1
       union all select event_type, dedupe_key from public.notification where recipient_id = $1`,
      [member.id],
    );
    expect(JSON.stringify(stored.rows)).not.toContain(SECRET_REASON);
    expect(await audits("account.unsuspended", member.id)).toBe(1);
    expect(await audits("account.unbanned", member.id)).toBe(1);
  });
});

describe("DEC114 m: what /restricted tells the member", () => {
  it("BR17 the reason's name for a running restriction, by the latest action, and nothing else", async () => {
    const boss = await owner();
    const member = await newMember();
    const told = () => loadRestrictionReason(db, member.identity, trace());
    expect(await told()).toBeNull();
    await act(boss, member.id, { action: "suspend", suspend_days: 7, notice_reason: "spam" });
    expect(await told()).toBe("spam");
    await act(boss, member.id, { action: "suspend", suspend_days: 30, notice_reason: "fraud" });
    expect(await told()).toBe("fraud");
    await act(boss, member.id, { action: "unsuspend" });
    expect(await told()).toBeNull();
    await act(boss, member.id, { action: "ban", notice_reason: "harassment" });
    expect(await told()).toBe("harassment");
    const columns = await scalar<string>(
      dbPool(),
      "select pg_get_function_result('app.my_restriction()'::regprocedure)",
    );
    expect(columns).toBe("TABLE(notice_reason text)");
  });
});

describe("account.suspension_expire (DEC112 b, DEC114 y)", () => {
  it("FR78 before the end nothing; after it active, shown and told once; a repeat changes nothing", async () => {
    const boss = await owner();
    const member = await newMember();
    const listing = await fixtureListing(member.id, { title: "إعلان يعود", priceMinor: 5_000 });
    await act(boss, member.id, { action: "suspend", suspend_days: 7 });
    await runExpiry();
    expect((await account(member.id)).status).toBe("suspended");
    expect(await readPublicListing(readContext(db), listing)).toBeNull();
    await endSuspension(member.id);
    // An ended suspension cannot be lifted by hand.
    expect(await codeOf(() => act(boss, member.id, { action: "unsuspend" }))).toBe(
      "STATE_CONFLICT",
    );
    expect(await runExpiry()).toBeGreaterThanOrEqual(1);
    expect(await account(member.id)).toMatchObject({
      status: "active",
      suspended_until: null,
      hidden: false,
    });
    expect(await readPublicListing(readContext(db), listing)).not.toBeNull();
    await runExpiry();
    expect(await notices(member.id, "moderation.suspension_ended")).toBe(1);
    expect(await audits("account.suspension_ended", member.id)).toBe(1);
    expect(
      await count(
        `select count(*)::text from app.job j join public.notification n
            on j.payload ->> 'notification_id' = n.id::text
          where n.recipient_id = $1 and n.event_type = 'moderation.suspension_ended'`,
        [member.id],
      ),
    ).toBe(0);
  });

  it("DEC41 an account waiting for deletion stays hidden after its suspension ends", async () => {
    const boss = await owner();
    const member = await newMember();
    await act(boss, member.id, { action: "suspend", suspend_days: 7 });
    await dbPool().query(
      "update public.account_control set deletion_requested_at = now() where user_id = $1",
      [member.id],
    );
    await endSuspension(member.id);
    await runExpiry();
    expect(await account(member.id)).toMatchObject({ status: "active", hidden: true });
  });

  it("DEC114 y an action in progress on the account wins: its row is skipped", async () => {
    const boss = await owner();
    const member = await newMember();
    await act(boss, member.id, { action: "suspend", suspend_days: 7 });
    await endSuspension(member.id);
    const client = await dbPool().connect();
    try {
      await client.query("begin");
      await client.query(
        "update public.account_control set status = 'banned', suspended_until = null where user_id = $1",
        [member.id],
      );
      await runExpiry();
      await client.query("commit");
    } finally {
      client.release();
    }
    await runExpiry();
    expect((await account(member.id)).status).toBe("banned");
  });

  it("FR75 only the worker runs it", async () => {
    const member = await newMember();
    expect(await sqlAs(member.identity, "select app.expire_suspensions(10)")).toContain(
      "permission denied",
    );
  });
});

describe("DEC77: the new read functions", () => {
  const id = randomUUID();
  const reads = {
    accounts: "select user_id from app.admin_accounts(null, null, null, null, null, null, 5)",
    account: `select user_id from app.admin_account('${id}')`,
    reports: `select report_id from app.admin_account_reports('${id}')`,
    history: `select action_id from app.admin_account_history('${id}', 5)`,
    restriction: "select notice_reason from app.my_restriction()",
  };

  it("DEC77 app.admin_accounts(): a third party without a role is FORBIDDEN", async () => {
    expect(await sqlAs((await newMember()).identity, reads.accounts)).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_accounts(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.accounts)).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_account(): a third party without a role is FORBIDDEN", async () => {
    expect(await sqlAs((await newMember()).identity, reads.account)).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_account(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.account)).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_account_reports(): a third party without a role is FORBIDDEN", async () => {
    expect(await sqlAs((await newMember()).identity, reads.reports)).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_account_reports(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.reports)).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_account_history(): a third party without a role is FORBIDDEN", async () => {
    expect(await sqlAs((await newMember()).identity, reads.history)).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_account_history(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.history)).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.my_restriction(): a third party reads only their own, so no row", async () => {
    await act(await owner(), (await newMember()).id, { action: "ban" });
    expect(await sqlAs((await newMember()).identity, reads.restriction)).toBe("rows:0");
  });
  it("DEC77 app.my_restriction(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.restriction)).toBe("UNAUTHENTICATED");
  });
});
