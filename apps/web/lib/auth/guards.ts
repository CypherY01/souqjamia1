// Server guards for the x-access levels of contracts/README.md (task 3.1, item 8): FR04, BR01,
// FR78, DEC73.
//   guest    nothing
//   session  a verified identity, a live session (app.session_context), not a limited session
//   member   session, then the order of app.assert_active_member(): DELETION_PENDING,
//            ACCOUNT_RESTRICTED, EMAIL_NOT_CONFIRMED, TERMS_NOT_ACKNOWLEDGED
//   recovery a live limited session (DEC73, a recovery link) within its 5 minutes (DEC38), for
//            API008 only (task 3.4). Any account state (FR78: a narrow, verified flow).
//   member_reauth  member, and a password check within the last 5 minutes (DEC38, task 3.6):
//            the newest password entry in amr. A login is one; API009 opens a new session for
//            another. Otherwise REAUTH_REQUIRED.
//   account_reauth member_reauth without the current-terms condition, for the deletion request
//            only (API026, DEC81, task 3.7).
//   staff, staff_reauth, platform_owner, platform_owner_reauth (task 7.1, DEC29, DEC109): member
//            with an active owner or moderator grant (platform_owner: owner only), FORBIDDEN
//            otherwise; _reauth adds the 5-minute window. DEC109: no aal2 until admin MFA (the
//            mark below and in app.staff_role_check). The admin session (DEC38, 8 hours and 30
//            minutes idle) is the database's: lib/admin/session.ts.
// role_holder (the MFA enrolment levels) comes with admin MFA, before the public launch (DEC109 b).
// Writes pass the guard here and again app.assert_active_member() inside
// the entry point: the database is the authority, the guard rejects early.
import type { enums } from "@souq/domain";
import { appDb, type AppDb } from "../db/app-client.ts";
import { ApiError, type ErrorCode } from "../http/errors.ts";
import { routes } from "../routes.ts";
import { limitedSessionExpired, type Identity } from "./identity.ts";

type AccountStatus = enums.AccountStatus;
type Role = enums.Role;

/** One row of app.session_context(). */
export interface SessionState {
  userId: string;
  /** For the site header (task 1.5). */
  displayName: string;
  accountStatus: AccountStatus;
  suspendedUntil: Date | null;
  deletionRequestedAt: Date | null;
  /** Banned, or suspended until a time still ahead (database clock). */
  restricted: boolean;
  emailConfirmed: boolean;
  termsAcknowledged: boolean;
  roles: Role[];
}

export interface SessionAuth {
  identity: Identity;
  state: SessionState;
}

export interface GuardContext {
  traceId: string;
  identity(): Promise<Identity | null>;
}

interface SessionContextRow {
  user_id: string;
  display_name: string;
  account_status: AccountStatus;
  suspended_until: Date | null;
  deletion_requested_at: Date | null;
  restricted: boolean;
  email_confirmed: boolean;
  terms_acknowledged: boolean;
  roles: Role[] | string;
}

/** pg returns an array of an enum type as its text form, {owner,moderator}. */
export function parseRoles(value: Role[] | string): Role[] {
  if (Array.isArray(value)) return value;
  const inner = value.replace(/^\{|\}$/g, "");
  return inner === "" ? [] : (inner.split(",") as Role[]);
}

/** The live session and account state, or UNAUTHENTICATED (FR04). */
export async function loadSessionState(
  identity: Identity,
  traceId: string,
  db: AppDb = appDb(),
): Promise<SessionState> {
  const row = await db.withActor(identity.claims, traceId, async (tx) => {
    const result = await tx.query<SessionContextRow>("select * from app.session_context()");
    return result.rows[0];
  });
  if (row === undefined) throw new ApiError("UNAUTHENTICATED");
  return {
    userId: row.user_id,
    displayName: row.display_name,
    accountStatus: row.account_status,
    suspendedUntil: row.suspended_until,
    deletionRequestedAt: row.deletion_requested_at,
    restricted: row.restricted,
    emailConfirmed: row.email_confirmed,
    termsAcknowledged: row.terms_acknowledged,
    roles: parseRoles(row.roles),
  };
}

/** Why a session may not use member access, in the order of app.assert_active_member(). */
export function memberDenial(state: SessionState): ErrorCode | null {
  if (state.deletionRequestedAt !== null) return "DELETION_PENDING";
  if (state.restricted) return "ACCOUNT_RESTRICTED";
  if (!state.emailConfirmed) return "EMAIL_NOT_CONFIRMED";
  if (!state.termsAcknowledged) return "TERMS_NOT_ACKNOWLEDGED";
  return null;
}

/** FR72: an account awaiting deletion can be recovered for 30 days after the request. */
export const DELETION_RECOVERY_DAYS = 30;

/** FR72: the end of the recovery period, as app.deletion_deadline() computes it. */
export function deletionDeadline(requestedAt: Date): Date {
  return new Date(requestedAt.getTime() + DELETION_RECOVERY_DAYS * 864e5);
}

/**
 * What /restricted shows (FR78, DEC41), or null for an account that is not restricted. Awaiting
 * deletion: `recoverable` while the deadline is ahead (task 3.7); after it, until the final
 * deletion (account.purge, DEC119), the account can still sign in but not recover.
 */
export type Restriction =
  | { kind: "deletion_pending"; deadline: Date; recoverable: boolean }
  | { kind: "banned" }
  | { kind: "suspended"; until: Date };

/** Deletion first: during the recovery window the account sees only that state (DEC41). */
export function restrictionOf(state: SessionState, nowMs = Date.now()): Restriction | null {
  if (state.deletionRequestedAt !== null) {
    const deadline = deletionDeadline(state.deletionRequestedAt);
    return { kind: "deletion_pending", deadline, recoverable: nowMs < deadline.getTime() };
  }
  if (!state.restricted) return null;
  if (state.accountStatus === "suspended" && state.suspendedUntil !== null) {
    return { kind: "suspended", until: state.suspendedUntil };
  }
  return { kind: "banned" };
}

/** DEC73 and DEC38: a limited session is refused here, and once older than 5 minutes it is over. */
export function limitedSessionDenial(identity: Identity, nowSeconds: number): ErrorCode | null {
  if (!identity.limited) return null;
  return limitedSessionExpired(identity, nowSeconds) ? "UNAUTHENTICATED" : "RECOVERY_SESSION_ONLY";
}

export interface GuardOptions {
  db?: AppDb;
  /** Unix seconds; tests pass a fixed clock. */
  nowSeconds?: number;
}

/**
 * The first half of x-access: session, without the database: a guest is UNAUTHENTICATED and a
 * limited session gets its DEC73 refusal. For a route whose own read function checks the live
 * session in the same query (API015 and app.me(), task 3.5); otherwise use requireSession.
 */
export async function requireIdentity(
  ctx: GuardContext,
  options: GuardOptions = {},
): Promise<Identity> {
  const identity = await ctx.identity();
  if (identity === null) throw new ApiError("UNAUTHENTICATED");
  const limited = limitedSessionDenial(identity, options.nowSeconds ?? Date.now() / 1000);
  if (limited !== null) throw new ApiError(limited);
  return identity;
}

/** x-access: session. Any account state, so restricted accounts can see their state (DEC58). */
export async function requireSession(
  ctx: GuardContext,
  options: GuardOptions = {},
): Promise<SessionAuth> {
  const identity = await requireIdentity(ctx, options);
  const state = await loadSessionState(identity, ctx.traceId, options.db);
  return { identity, state };
}

/**
 * x-access: recovery, without the database (task 3.4): a guest or a limited session past its
 * 5 minutes is UNAUTHENTICATED, an ordinary session FORBIDDEN (it changes its password from the
 * account page, task 3.6), and a limited session within its 5 minutes passes (null).
 */
export function recoveryDenial(
  identity: Identity | null,
  nowSeconds = Date.now() / 1000,
): ErrorCode | null {
  if (identity === null) return "UNAUTHENTICATED";
  if (!identity.limited) return "FORBIDDEN";
  return limitedSessionExpired(identity, nowSeconds) ? "UNAUTHENTICATED" : null;
}

/** x-access: recovery (DEC38, DEC73), with the live-session check of app.session_context(). */
export async function requireRecovery(
  ctx: GuardContext,
  options: GuardOptions = {},
): Promise<SessionAuth> {
  const identity = await ctx.identity();
  const denial = recoveryDenial(identity, options.nowSeconds ?? Date.now() / 1000);
  if (denial !== null || identity === null) throw new ApiError(denial ?? "UNAUTHENTICATED");
  const state = await loadSessionState(identity, ctx.traceId, options.db);
  return { identity, state };
}

/**
 * Item 8, server pages: where a member page sends this visitor, or null to render it. A guest
 * or an ended session goes to the login page with the path to come back to (a local path only,
 * TC02 in task 3.3), a limited session to the new-password page within its 5 minutes and to the
 * login page after them (task 3.4), and a restricted account or one awaiting deletion to
 * /restricted (FR78, DEC41). Email and terms are not redirects: the page shows what is missing,
 * and every write is refused.
 */
export function memberPageRedirect(
  auth: SessionAuth | null,
  path: string,
  nowSeconds = Date.now() / 1000,
): string | null {
  if (auth === null) return `${routes.login}?next=${encodeURIComponent(path)}`;
  if (auth.identity.limited) return limitedSessionPage(auth.identity, nowSeconds);
  const denial = memberDenial(auth.state);
  if (denial === "DELETION_PENDING" || denial === "ACCOUNT_RESTRICTED") return routes.restricted;
  return null;
}

/** Task 3.4: a limited session belongs on the new-password page, until its 5 minutes are over. */
export function limitedSessionPage(identity: Identity, nowSeconds = Date.now() / 1000): string {
  return limitedSessionExpired(identity, nowSeconds) ? routes.login : routes.account.reset;
}

/** DEC38: a sensitive change needs a password check within the last 5 minutes. */
export const REAUTH_SECONDS = 5 * 60;

/**
 * Task 3.6: when the reauthentication window of this session closes (Unix seconds): its newest
 * password entry in amr plus 5 minutes, or null for a session without one (a limited session).
 */
export function reauthenticatedUntil(identity: Identity): number | null {
  const times = identity.amr
    .filter((entry) => entry.method === "password")
    .map((entry) => entry.timestamp);
  return times.length === 0 ? null : Math.max(...times) + REAUTH_SECONDS;
}

/** For the security page: the end of the window while it is open, otherwise null. */
export function openReauthWindow(identity: Identity, nowSeconds = Date.now() / 1000): Date | null {
  const until = reauthenticatedUntil(identity);
  return until !== null && nowSeconds <= until ? new Date(until * 1000) : null;
}

/** x-access: member_reauth without the database: REAUTH_REQUIRED once the window is closed. */
export function reauthDenial(identity: Identity, nowSeconds: number): ErrorCode | null {
  const until = reauthenticatedUntil(identity);
  return until !== null && nowSeconds <= until ? null : "REAUTH_REQUIRED";
}

/**
 * DEC81 (task 3.7): who may request the deletion of their account. memberDenial without the
 * current-terms condition: leaving is not a market write. A restricted account is refused and
 * pointed to the contact address.
 */
export function accountOwnerDenial(state: SessionState): ErrorCode | null {
  const denial = memberDenial(state);
  return denial === "TERMS_NOT_ACKNOWLEDGED" ? null : denial;
}

/** x-access: member (BR01, DEC36, DEC63). */
export async function requireMember(
  ctx: GuardContext,
  options: GuardOptions = {},
): Promise<SessionAuth> {
  const auth = await requireSession(ctx, options);
  const denial = memberDenial(auth.state);
  if (denial !== null) throw new ApiError(denial);
  return auth;
}

/**
 * x-access: member_reauth (DEC38, task 3.6): member first, so a restricted or unconfirmed
 * account gets its own code, then the 5-minute window.
 */
export async function requireMemberReauth(
  ctx: GuardContext,
  options: GuardOptions = {},
): Promise<SessionAuth> {
  const auth = await requireMember(ctx, options);
  const denial = reauthDenial(auth.identity, options.nowSeconds ?? Date.now() / 1000);
  if (denial !== null) throw new ApiError(denial);
  return auth;
}

/**
 * x-access: account_reauth (API026, DEC81): a live ordinary session, accountOwnerDenial, then the
 * 5-minute window of DEC38. app.request_account_deletion() checks the account again.
 */
export async function requireAccountReauth(
  ctx: GuardContext,
  options: GuardOptions = {},
): Promise<SessionAuth> {
  const auth = await requireSession(ctx, options);
  const denial = accountOwnerDenial(auth.state);
  if (denial !== null) throw new ApiError(denial);
  const window = reauthDenial(auth.identity, options.nowSeconds ?? Date.now() / 1000);
  if (window !== null) throw new ApiError(window);
  return auth;
}

/** Task 7.1: which staff level a route needs (DEC29). */
export interface StaffLevel {
  /** platform_owner: the owner role only. */
  ownerOnly: boolean;
  /** The _reauth levels: a password entry within 5 minutes (DEC38). */
  reauth: boolean;
}

/**
 * Task 7.1 (DEC29, DEC109): why a session may not use a staff level: memberDenial first, then
 * FORBIDDEN without the role. DEC109: admin MFA (aal2) is deferred to before the public launch;
 * its check goes here, with app.staff_role_check in the database.
 */
export function staffDenial(state: SessionState, ownerOnly: boolean): ErrorCode | null {
  const member = memberDenial(state);
  if (member !== null) return member;
  const allowed = ownerOnly ? state.roles.includes("owner") : state.roles.length > 0;
  return allowed ? null : "FORBIDDEN";
}

/** x-access: staff, staff_reauth, platform_owner and platform_owner_reauth (task 7.1). */
export async function requireStaff(
  ctx: GuardContext,
  level: StaffLevel,
  options: GuardOptions = {},
): Promise<SessionAuth> {
  const auth = await requireSession(ctx, options);
  const denial = staffDenial(auth.state, level.ownerOnly);
  if (denial !== null) throw new ApiError(denial);
  if (level.reauth) {
    const window = reauthDenial(auth.identity, options.nowSeconds ?? Date.now() / 1000);
    if (window !== null) throw new ApiError(window);
  }
  return auth;
}
