// Task 7.4 (plan/task-7.4.md, DEC114): the members in the admin panel. API087 (FR54, FR77) finds
// one, the member's page reads one, API088 (FR78, BR11, BR36, DEC39, DEC53, DEC57, DEC113) warns,
// suspends, bans or lifts.
//  - Guards: staff for the reads (DEC114 a), staff_reauth for API088 (a password entry within 5
//    minutes, DEC38), then the admin session (lib/admin/session.ts).
//  - The database decides who sees whom (app.admin_account_visible): a moderator never sees
//    anyone with a role; the email is for the owner role only (DEC114 c). Anything else is the same
//    NOT_FOUND. Opening a member's page writes account.viewed in the audit (SEC09).
//  - The searched text, the email and the staff's own reason never go to a log, a notification,
//    an email or the audit.
// Framework-free, so integration tests run it as is.
import {
  ACCOUNT_ACTIONS,
  ACCOUNT_HISTORY_FIRST,
  isReportReason,
  parseAdminReason,
  type AccountAction,
  type AccountStateNow,
  type enums,
} from "@souq/domain";
import { z } from "zod";
import { requireStaff, parseRoles, type GuardContext } from "../auth/guards.ts";
import type { AppDb, Tx } from "../db/app-client.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { publicImageSet, type ImageSet } from "../media/public.ts";
import { enterAdminSession } from "./session.ts";

export interface AdminAccountsContext extends GuardContext {
  db: AppDb;
}

export interface AdminAccountSearchContext extends AdminAccountsContext {
  appSecret: string;
}

/** contracts AdminAccount. */
export interface AdminAccount {
  id: string;
  display_name: string;
  /** DEC114 c: null in a list and for a moderator. */
  email: string | null;
  /** The state now (DEC112 b). */
  account_status: AccountStateNow;
  suspended_until: string | null;
  deletion_requested_at: string | null;
  roles: enums.Role[];
  joined_at: string;
  version: number;
}

/** A row of the page's list: the contract's account and the avatar with public copies. */
export interface AdminAccountRow extends AdminAccount {
  avatar_media_id: string | null;
}

/** DEC114 z: an open case about the member that the staff member may review. */
export interface AccountReport {
  id: string;
  target_type: enums.ReportTargetType;
  target_label: string | null;
  reason: enums.ReportReason;
  status: enums.ReportStatus;
  created_at: string;
}

/** DEC114 s: one action of the member's history. */
export interface AccountHistoryItem {
  id: string;
  action: enums.ModerationAction;
  target_type: "listing" | "wanted" | "review" | "user";
  /** Task 7.5: the content's page is linked from its hiding. */
  target_id: string;
  suspend_days: number | null;
  ends_at: string | null;
  reversed_at: string | null;
  notice_reason: enums.ReportReason | null;
  /** null when it closed the staff member's own report (TC76). */
  reason: string | null;
  actor_name: string | null;
  own_report: boolean;
  /** The case, when the staff member may review it. */
  report_id: string | null;
  /** DEC115 y: the name a reset removed (the staff only). */
  previous_name: string | null;
  created_at: string;
}

export interface AdminAccountDetail extends AdminAccount {
  avatar: ImageSet | null;
  public_page: boolean;
  active_listings: number;
  active_wanted: number;
  is_self: boolean;
  /** DEC114 w: a moderator with an open report on this member takes no direct action. */
  reporter_blocked: boolean;
  /** API118's expected_version (the profile's own). */
  profile_version: number;
  /** DEC115 y: the name is one the site gave already. */
  name_system: boolean;
  has_avatar: boolean;
  reports: AccountReport[];
  reports_total: number;
  history: AccountHistoryItem[];
  history_total: number;
}

export interface AdminAccountPage {
  items: AdminAccountRow[];
  nextCursor: string | null;
}

export interface AdminAccountsRequest {
  /** The typed text, trimmed; null for none. */
  q: string | null;
  status: AccountStateNow | null;
  cursor: string | null;
  limit: number;
}

const UUID_TEXT = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID = new RegExp(`^${UUID_TEXT}$`, "i");
const PROFILE_LINK = new RegExp(`/profile/(${UUID_TEXT})(?:[/?#]|$)`, "i");
const STATES: readonly AccountStateNow[] = ["active", "suspended", "banned"];
/** The contract's Query parameter. */
const QUERY_MAX = 400;

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

// ---------- API087 ----------

/** API087's query: ?q, ?status (an AccountStatus), ?cursor, ?limit. */
export function adminAccountsRequest(params: URLSearchParams): AdminAccountsRequest {
  for (const name of params.keys()) {
    if (!["q", "status", "cursor", "limit"].includes(name)) {
      throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: name, code: "unknown" }] });
    }
  }
  const q = (params.get("q") ?? "").trim();
  if (q.length > QUERY_MAX) {
    throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: "q", code: "too_long" }] });
  }
  const rawStatus = params.get("status") ?? "";
  const status = STATES.find((value) => value === rawStatus) ?? null;
  if (rawStatus !== "" && status === null) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "status", code: "invalid_value" }],
    });
  }
  const cursor = params.get("cursor") ?? "";
  return {
    q: q === "" ? null : q,
    status,
    cursor: cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

export type AccountSearch = { by: "none" } | { by: "id" | "email" | "name"; value: string };

/**
 * DEC114 b: a profile link or id, a whole email address (the owner role only; for a moderator it
 * is searched as a name and finds nobody), or a part of the name.
 */
export function accountSearchOf(q: string | null, owner: boolean): AccountSearch {
  if (q === null) return { by: "none" };
  const id = UUID.test(q) ? q : PROFILE_LINK.exec(q)?.[1];
  if (id !== undefined) return { by: "id", value: id.toLowerCase() };
  return { by: owner && q.includes("@") ? "email" : "name", value: q };
}

function cursorFilters(request: AdminAccountsRequest): Record<string, unknown> {
  return { list: "API087", q: request.q, status: request.status };
}

function afterOf(
  appSecret: string,
  request: AdminAccountsRequest,
): [string, string] | [null, null] {
  if (request.cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, request.cursor, cursorFilters(request));
  const [value, id] = keys;
  if (keys.length !== 2 || typeof value !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [value, id];
}

/** API087's rows in a transaction that has entered the admin session. */
export async function adminAccountRows(
  tx: Tx,
  appSecret: string,
  owner: boolean,
  request: AdminAccountsRequest,
): Promise<AdminAccountPage> {
  const after = afterOf(appSecret, request);
  const search = accountSearchOf(request.q, owner);
  const only = (by: AccountSearch["by"]): string | null =>
    search.by !== "none" && search.by === by ? search.value : null;
  const result = await tx.query<{
    user_id: string;
    display_name: string;
    avatar_media_id: string | null;
    account_state: AccountStateNow;
    suspended_until: Date | null;
    deletion_requested_at: Date | null;
    roles: enums.Role[] | string;
    joined_at: Date;
    version: number;
    sort_key: string;
  }>(
    `select user_id, display_name, avatar_media_id, account_state, suspended_until,
            deletion_requested_at, roles, joined_at, version, sort_key
       from app.admin_accounts($1, $2::uuid, $3, $4, $5, $6::uuid, $7)`,
    [
      only("name"),
      only("id"),
      only("email"),
      request.status,
      after[0],
      after[1],
      request.limit + 1,
    ],
  );
  const page = result.rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      id: row.user_id,
      display_name: row.display_name,
      email: null,
      account_status: row.account_state,
      suspended_until: iso(row.suspended_until),
      deletion_requested_at: iso(row.deletion_requested_at),
      roles: parseRoles(row.roles),
      joined_at: row.joined_at.toISOString(),
      version: row.version,
      avatar_media_id: row.avatar_media_id,
    })),
    nextCursor:
      result.rows.length > request.limit && last !== undefined
        ? encodeCursor(appSecret, [last.sort_key, last.user_id], cursorFilters(request))
        : null,
  };
}

/** API087: one page of the search. */
export async function readAdminAccounts(
  ctx: AdminAccountSearchContext,
  request: AdminAccountsRequest,
): Promise<{ items: AdminAccount[]; nextCursor: string | null }> {
  const { identity, state } = await requireStaff(
    ctx,
    { ownerOnly: false, reauth: false },
    { db: ctx.db },
  );
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  const page = await ctx.db.withActor(identity.claims, ctx.traceId, (tx) =>
    adminAccountRows(tx, ctx.appSecret, state.roles.includes("owner"), request),
  );
  return {
    // The contract's account: the avatar is the page's own.
    items: page.items.map((row) => ({
      id: row.id,
      display_name: row.display_name,
      email: row.email,
      account_status: row.account_status,
      suspended_until: row.suspended_until,
      deletion_requested_at: row.deletion_requested_at,
      roles: row.roles,
      joined_at: row.joined_at,
      version: row.version,
    })),
    nextCursor: page.nextCursor,
  };
}

// ---------- The member's page ----------

interface AccountRow {
  user_id: string;
  display_name: string;
  avatar_media_id: string | null;
  email: string | null;
  account_state: AccountStateNow;
  suspended_until: Date | null;
  deletion_requested_at: Date | null;
  roles: enums.Role[] | string;
  joined_at: Date;
  version: number;
  public_page: boolean;
  active_listings: number;
  active_wanted: number;
  is_self: boolean;
  reporter_blocked: boolean;
  profile_version: number;
  has_avatar: boolean;
  name_system: boolean;
}

async function accountRow(tx: Tx, id: string): Promise<AccountRow | null> {
  const result = await tx.query<AccountRow>(
    `select user_id, display_name, avatar_media_id, email, account_state, suspended_until,
            deletion_requested_at, roles, joined_at, version, public_page, active_listings,
            active_wanted, is_self, reporter_blocked, profile_version, has_avatar, name_system
       from app.admin_account($1::uuid)`,
    [id],
  );
  return result.rows[0] ?? null;
}

function accountOf(row: AccountRow): AdminAccount {
  return {
    id: row.user_id,
    display_name: row.display_name,
    email: row.email,
    account_status: row.account_state,
    suspended_until: iso(row.suspended_until),
    deletion_requested_at: iso(row.deletion_requested_at),
    roles: parseRoles(row.roles),
    joined_at: row.joined_at.toISOString(),
    version: row.version,
  };
}

/** DEC114 d, s and z, SEC09: opens a member's page (audited), then reads it; else NOT_FOUND. */
export async function openAdminAccount(
  tx: Tx,
  id: string,
  options: { supabaseUrl: string; allHistory: boolean },
): Promise<AdminAccountDetail> {
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  await tx.query("select app.open_admin_account($1::uuid)", [id]);
  const row = await accountRow(tx, id);
  if (row === null) throw new ApiError("NOT_FOUND");
  const reports = await tx.query<{
    report_id: string;
    target_type: enums.ReportTargetType;
    target_label: string | null;
    reason: enums.ReportReason;
    status: enums.ReportStatus;
    created_at: Date;
    total: number;
  }>(
    `select report_id, target_type, target_label, reason, status, created_at, total
       from app.admin_account_reports($1::uuid)`,
    [id],
  );
  const history = await tx.query<{
    action_id: string;
    action: enums.ModerationAction;
    target_type: AccountHistoryItem["target_type"];
    target_id: string;
    suspend_days: number | null;
    ends_at: Date | null;
    reversed_at: Date | null;
    notice_reason: enums.ReportReason | null;
    reason: string | null;
    actor_name: string | null;
    own_report: boolean;
    report_id: string | null;
    created_at: Date;
    previous_name: string | null;
    total: number;
  }>(
    `select action_id, action, target_type, target_id, suspend_days, ends_at, reversed_at,
            notice_reason, reason, actor_name, own_report, report_id, created_at, previous_name,
            total
       from app.admin_account_history($1::uuid, $2)`,
    [id, options.allHistory ? null : ACCOUNT_HISTORY_FIRST],
  );
  return {
    ...accountOf(row),
    avatar:
      row.avatar_media_id === null
        ? null
        : publicImageSet(options.supabaseUrl, row.avatar_media_id),
    public_page: row.public_page,
    active_listings: row.active_listings,
    active_wanted: row.active_wanted,
    is_self: row.is_self,
    reporter_blocked: row.reporter_blocked,
    profile_version: row.profile_version,
    has_avatar: row.has_avatar,
    name_system: row.name_system,
    reports: reports.rows.map((item) => ({
      id: item.report_id,
      target_type: item.target_type,
      target_label: item.target_label,
      reason: item.reason,
      status: item.status,
      created_at: item.created_at.toISOString(),
    })),
    reports_total: reports.rows[0]?.total ?? 0,
    history: history.rows.map((item) => ({
      id: item.action_id,
      action: item.action,
      target_type: item.target_type,
      target_id: item.target_id,
      suspend_days: item.suspend_days,
      ends_at: iso(item.ends_at),
      reversed_at: iso(item.reversed_at),
      notice_reason: item.notice_reason,
      reason: item.reason,
      actor_name: item.actor_name,
      own_report: item.own_report,
      report_id: item.report_id,
      previous_name: item.previous_name,
      created_at: item.created_at.toISOString(),
    })),
    history_total: history.rows[0]?.total ?? 0,
  };
}

// ---------- API088 ----------

/** contracts AccountActionInput (with notice_reason, DEC114 e). */
export const AccountActionBody = z.strictObject({
  action: z.string(),
  suspend_days: z.number().int().optional(),
  reason: z.string(),
  notice_reason: z.string().nullable().optional(),
  expected_version: z.number().int().min(1),
});

function actionOf(value: string): AccountAction {
  const found = ACCOUNT_ACTIONS.find((item) => item === value);
  if (found === undefined) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "action", code: "invalid_value" }],
    });
  }
  return found;
}

/**
 * API088: the action, its audit and its notice in one transaction. The database checks everything
 * again: never oneself, who sees whom, ban and unban for the owner role (DEC53, TC57), a
 * moderator's own open report (DEC114 w), DEC57, DEC113, the version (409) and RL12.
 */
export async function actOnAccount(
  ctx: AdminAccountsContext,
  id: string,
  input: z.infer<typeof AccountActionBody>,
): Promise<AdminAccount> {
  const { identity } = await requireStaff(ctx, { ownerOnly: false, reauth: true }, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const action = actionOf(input.action);
  const reason = parseAdminReason(input.reason);
  if (!reason.ok) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "reason", code: reason.error }],
    });
  }
  const notice = input.notice_reason ?? null;
  if (notice !== null && !isReportReason(notice)) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "notice_reason", code: "invalid_value" }],
    });
  }
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  // DEC72: the whole body may run again with the same input.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.act_on_account($1::uuid, $2, $3, $4, $5, $6)", [
      id,
      action,
      input.suspend_days ?? null,
      reason.value,
      notice,
      input.expected_version,
    ]);
    const row = await accountRow(tx, id);
    if (row === null) throw new ApiError("NOT_FOUND");
    return accountOf(row);
  });
}
