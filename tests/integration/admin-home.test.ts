// Task m3 (plan/task-m3.md, DEC117 d, l and m): the admin panel's numbers and «صلاحياتك» against the
// real server code and the real database. FR54, DEC29, DEC77, DEC109, TC57.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { CONTENT_TYPES, STAFF_PERMISSIONS, type StaffPermission } from "@souq/domain";
import {
  actOnAccount,
  adminAccountRows,
  adminAccountsRequest,
  openAdminAccount,
} from "../../apps/web/lib/admin/accounts.ts";
import {
  adminContentRequest,
  adminContentRows,
  moderateContent,
  moderateProfile,
} from "../../apps/web/lib/admin/content.ts";
import { adminHomeCounts, type AdminHomeCounts } from "../../apps/web/lib/admin/home.ts";
import {
  adminReportRows,
  assignReport,
  decideReport,
  readAdminReport,
  readAdminReports,
} from "../../apps/web/lib/admin/reports.ts";
import { grantRole } from "../../apps/web/lib/admin/roles.ts";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  readConversation,
  startConversation,
} from "../../apps/web/lib/conversations/conversations.ts";
import { sendMessage } from "../../apps/web/lib/conversations/messages.ts";
import { ApiError } from "../../apps/web/lib/http/errors.ts";
import { createReport } from "../../apps/web/lib/reports/reports.ts";
import { jsonRequest } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, rolledBack, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { webDb } from "./_harness/web.ts";

const db = webDb();
const REASON = "سبب اختبار الرئيسية";

interface Member {
  id: string;
  identity: Identity;
}
const members: string[] = [];

async function newMember(name = "عضو رئيسية تجريبي"): Promise<Member> {
  const member = await signUpMember(name);
  const { identity } = await memberIdentity(member);
  members.push(member.id);
  return { id: member.id, identity };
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
    sharedOwner = await newMember("مالك رئيسية تجريبي");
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
  const member = await newMember("مشرف رئيسية تجريبي");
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
    if (error instanceof ApiError) return error.code;
    throw error;
  }
  return "OK";
}

/** Enters (or keeps) the admin session, as every admin page does first. */
async function enter(staff: Member): Promise<void> {
  await readAdminReports(ctx(staff.identity), {
    status: null,
    assigned: "any",
    cursor: null,
    limit: 1,
  });
}

async function counts(staff: Member): Promise<AdminHomeCounts> {
  await enter(staff);
  return db.withActor(staff.identity.claims, trace(), (tx) => adminHomeCounts(tx));
}

async function report(target: string, type: "user" | "listing" = "user"): Promise<string> {
  const reporter = await newMember("مبلّغ رئيسية تجريبي");
  const request = new Request("http://localhost:3000/api/reports", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({ target_type: type, target_id: target, reason: "spam" }),
  });
  return (await createReport(request, ctx(reporter.identity))).receipt.id;
}

const versionOf = (id: string) =>
  scalar<number>(dbPool(), "select version from public.account_control where user_id = $1", [id]);

async function act(staff: Member, id: string, action: Record<string, unknown>) {
  return actOnAccount(ctx(staff.identity), id, {
    ...action,
    notice_reason: "harassment",
    reason: REASON,
    expected_version: await versionOf(id),
  } as never);
}

async function hide(staff: Member, listing: string) {
  return moderateContent(ctx(staff.identity), "listing", listing, {
    action: "hide",
    reason: REASON,
    notice_reason: "fraud",
    expected_version: await scalar<number>(
      dbPool(),
      "select version from public.listing where id = $1",
      [listing],
    ),
  });
}

/** How many rows the lists themselves hold for this staff member, page after page. */
async function listed(staff: Member): Promise<Omit<AdminHomeCounts, "moderatorActive">> {
  await enter(staff);
  return db.withActor(staff.identity.claims, trace(), async (tx) => {
    async function all(
      page: (cursor: string | null) => Promise<{ items: unknown[]; nextCursor: string | null }>,
    ): Promise<number> {
      let total = 0;
      let cursor: string | null = null;
      do {
        const result = await page(cursor);
        total += result.items.length;
        cursor = result.nextCursor;
      } while (cursor !== null);
      return total;
    }
    const query = (values: Record<string, string>, cursor: string | null) =>
      new URLSearchParams({ ...values, limit: "50", ...(cursor === null ? {} : { cursor }) });
    const hidden = { listing: 0, wanted: 0, review: 0 };
    const openReports = await all((cursor) =>
      adminReportRows(tx, TEST_APP_SECRET, { status: null, assigned: "any", cursor, limit: 50 }),
    );
    const suspended = await all((cursor) =>
      adminAccountRows(
        tx,
        TEST_APP_SECRET,
        staff === sharedOwner,
        adminAccountsRequest(query({ status: "suspended" }, cursor)),
      ),
    );
    for (const type of CONTENT_TYPES) {
      hidden[type] = await all((cursor) =>
        adminContentRows(
          tx,
          TEST_APP_SECRET,
          adminContentRequest(query({ type, moderation: "hidden" }, cursor), true),
        ),
      );
    }
    return { openReports, suspended, hidden };
  });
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
      return `rows:${String((await client.query(sql)).rowCount)}`;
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
      where reporter_id = any($1::uuid[]) and closed_at is null`,
    [members, sharedOwner?.id ?? null],
  );
  await dbPool().query(
    `update public.listing
        set status = 'archived', archive_reason = 'owner', archived_at = now(),
            previous_status = 'active', moderation_hidden_at = null
      where seller_id = any($1::uuid[]) and status <> 'archived'`,
    [members],
  );
  await dbPool().query(
    `update public.account_control set status = 'active', suspended_until = null
      where user_id = any($1::uuid[])`,
    [members],
  );
  await db.end();
  await closeDb();
});

beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL12:%' or scope like 'RL06:%' or scope like 'RL07:%'`,
  );
});

describe("DEC117 d: the numbers are what the staff member may open", () => {
  it("DEC117 d each number equals its own list, for the owner and for a moderator", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const staffSeller = await newModerator();
    const [suspended, banned, seller] = [await newMember(), await newMember(), await newMember()];
    const before = { boss: await counts(boss), moderator: await counts(moderator) };

    await act(boss, suspended.id, { action: "suspend", suspend_days: 7 });
    await act(boss, banned.id, { action: "ban" });
    await hide(boss, await fixtureListing(seller.id, { title: "إعلان مخفي تجريبي" }));
    // Another staff member's content and a case about them: the owner only.
    await hide(boss, await fixtureListing(staffSeller.id, { title: "إعلان مشرف تجريبي" }));
    await report(staffSeller.id);
    await report((await newMember()).id);

    const after = { boss: await counts(boss), moderator: await counts(moderator) };
    const change = (who: "boss" | "moderator") => [
      after[who].openReports - before[who].openReports,
      after[who].suspended - before[who].suspended,
      after[who].hidden.listing - before[who].hidden.listing,
    ];
    // The banned account is no suspension.
    expect(change("boss")).toEqual([2, 1, 2]);
    expect(change("moderator")).toEqual([1, 1, 1]);
    expect(after.boss).toMatchObject(await listed(boss));
    expect(after.moderator).toMatchObject(await listed(moderator));
  });

  it("DEC117 d a suspension that ended is not counted, before its job runs", async () => {
    const boss = await owner();
    const member = await newMember();
    await act(boss, member.id, { action: "suspend", suspend_days: 7 });
    const running = (await counts(boss)).suspended;
    await dbPool().query(
      `update public.account_control set suspended_until = now() - interval '1 minute'
        where user_id = $1`,
      [member.id],
    );
    expect((await counts(boss)).suspended).toBe(running - 1);
  });

  it("DEC117 m moderatorActive only while a moderator can review: none, suspended, active", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    await enter(boss);
    const states = await rolledBack(async (client) => {
      const read = async () => {
        await client.query("set local role souq_web");
        const result = await client.query<{ moderator_active: boolean }>(
          "select moderator_active from app.admin_home_counts()",
        );
        await client.query("reset role");
        return result.rows[0]?.moderator_active;
      };
      await client.query("select set_config('app.role_maintenance', 'on', true)");
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(boss.identity.claims),
      ]);
      await client.query(
        "delete from public.role_grant where role = 'moderator' and user_id <> $1",
        [moderator.id],
      );
      const active = await read();
      await client.query(
        `update public.account_control set status = 'suspended',
                suspended_until = now() + interval '7 days' where user_id = $1`,
        [moderator.id],
      );
      const suspended = await read();
      await client.query("delete from public.role_grant where role = 'moderator'");
      return { active, suspended, none: await read() };
    });
    expect(states).toEqual({ active: true, suspended: false, none: false });
  });

  it("DEC77 app.admin_home_counts(): a third party without a role is FORBIDDEN", async () => {
    const member = await newMember();
    expect(await sqlAs(member.identity, "select open_reports from app.admin_home_counts()")).toBe(
      "FORBIDDEN",
    );
  });

  it("DEC77 app.admin_home_counts(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, "select open_reports from app.admin_home_counts()")).toBe(
      "UNAUTHENTICATED",
    );
  });
});

describe("DEC117 l: «صلاحياتك» says what the server allows", () => {
  /** One attempt per line of the table; true when the server let this staff member do it. */
  const attempts: Record<StaffPermission["key"], (staff: Member) => Promise<boolean>> = {
    async review_reports(staff) {
      const id = await report((await newMember()).id);
      const { version } = await readAdminReport(ctx(staff.identity), id);
      return ok(() =>
        decideReport(ctx(staff.identity), id, {
          decision: "dismiss",
          reason: REASON,
          notice_reason: null,
          expected_version: version,
        }),
      );
    },
    async restrict_members(staff) {
      const { id } = await newMember();
      return (
        (await ok(() => act(staff, id, { action: "warning" }))) &&
        (await ok(() => act(staff, id, { action: "suspend", suspend_days: 7 }))) &&
        ok(async () =>
          actOnAccount(ctx(staff.identity), id, {
            action: "unsuspend",
            reason: REASON,
            expected_version: await versionOf(id),
          }),
        )
      );
    },
    async reset_profile(staff) {
      const { id } = await newMember();
      return ok(async () =>
        moderateProfile(ctx(staff.identity), id, {
          action: "reset_display_name",
          reason: REASON,
          notice_reason: "harassment",
          expected_version: await scalar<number>(
            dbPool(),
            "select version from public.profile where id = $1",
            [id],
          ),
        }),
      );
    },
    async moderate_content(staff) {
      const listing = await fixtureListing((await newMember()).id, { title: "إعلان صلاحيات" });
      return ok(() => hide(staff, listing));
    },
    async ban(staff) {
      const { id } = await newMember();
      return ok(() => act(staff, id, { action: "ban" }));
    },
    async member_email(staff) {
      const { id } = await newMember();
      await enter(staff);
      const detail = await db.withActor(staff.identity.claims, trace(), (tx) =>
        openAdminAccount(tx, id, { supabaseUrl: inject("stack").apiUrl, allHistory: false }),
      );
      return detail.email !== null;
    },
    async assign_cases(staff) {
      const other = await newModerator();
      const id = await report((await newMember()).id);
      const { version } = await readAdminReport(ctx(staff.identity), id);
      return ok(() =>
        assignReport(ctx(staff.identity), id, {
          reviewer_id: other.id,
          expected_version: version,
        }),
      );
    },
    async staff_reports(staff) {
      const id = await report((await newModerator()).id);
      return ok(() => readAdminReport(ctx(staff.identity), id));
    },
    async manage_roles(staff) {
      const { id } = await newMember();
      return ok(() => grantRole(ctx(staff.identity), id, "moderator", { reason: REASON }));
    },
    async browse_conversations(staff) {
      const [seller, buyer] = [await newMember(), await newMember()];
      const listing = await fixtureListing(seller.id, { title: "إعلان محادثة صلاحيات" });
      const { conversation } = await startConversation(
        jsonRequest("/api/conversations", { listing_id: listing }),
        ctx(buyer.identity),
      );
      await sendMessage(
        jsonRequest(`/api/conversations/${conversation.id}/messages`, {
          client_message_id: randomUUID(),
          body: "رسالة تجريبية",
        }),
        ctx(buyer.identity),
        conversation.id,
      );
      return ok(() => readConversation(ctx(staff.identity), conversation.id));
    },
  };

  async function ok(run: () => Promise<unknown>): Promise<boolean> {
    const code = await codeOf(run);
    if (code !== "OK") expect(["FORBIDDEN", "NOT_FOUND"]).toContain(code);
    return code === "OK";
  }

  it.each(STAFF_PERMISSIONS.map((item) => [item.key, item] as const))(
    "DEC117 l %s: the table matches the server for the owner and the moderator",
    async (key, item) => {
      expect({
        owner: await attempts[key](await owner()),
        moderator: await attempts[key](await newModerator()),
      }).toEqual({ owner: item.owner, moderator: item.moderator });
    },
  );
});
