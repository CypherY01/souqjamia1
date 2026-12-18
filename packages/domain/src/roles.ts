// Task 7.1 (plan/task-7.1.md, DEC29, DEC109): the role rules that the browser and the server
// share. The database decides (app.grant_role, app.revoke_role, role_grant_guard); these parse
// the input the same way and say what the admin panel shows.
import type { Role } from "./enums.ts";
import { countChars, normalizeText } from "./text.ts";

/** AdminReason (contracts): 1 to 2000 code points after NFC and trimming (BR11, BR36). */
export const ADMIN_REASON_MAX = 2000;
/** DEC38, DEC109 c: an admin session lasts at most 8 hours, and 30 minutes without a request. */
export const ADMIN_SESSION_MAX_HOURS = 8;
export const ADMIN_SESSION_IDLE_MINUTES = 30;
/** DEC109 e: the only role API101 and API102 change; the owner role comes from the bootstrap. */
export const GRANTABLE_ROLES = ["moderator"] as const satisfies readonly Role[];

export type AdminReasonResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly error: "required" | "too_long" };

/** The reason as stored (app.admin_reason): NFC, trimmed, 1 to 2000 code points. */
export function parseAdminReason(input: string | null | undefined): AdminReasonResult {
  const value = normalizeText(input ?? "");
  if (value === "") return { ok: false, error: "required" };
  if (countChars(value) > ADMIN_REASON_MAX) return { ok: false, error: "too_long" };
  return { ok: true, value };
}

/** DEC29: the owner manages roles (API100 to API102); a moderator never does (TC57). */
export function canManageRoles(roles: readonly Role[]): boolean {
  return roles.includes("owner");
}

/** DEC109 h: whether the member sees the admin panel at all. */
export function isStaff(roles: readonly Role[]): boolean {
  return roles.length > 0;
}

/** A member id from a profile link (/profile/<id>, as shared) or the bare id, else null. */
export function memberIdFrom(input: string): string | null {
  const match =
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?(?:[?#].*)?$/i.exec(
      input.trim(),
    );
  return match?.[1] === undefined ? null : match[1].toLowerCase();
}
