// Task 7.1 (plan/task-7.1.md, DEC29, DEC109): the role grants. API100 (FR77), API101 and API102
// (FR77, SEC02, TC57, TC67, RL12).
//  - Guards: platform_owner for API100, platform_owner_reauth for API101 and API102 (the owner
//    role, a password entry within 5 minutes), then the admin session (lib/admin/session.ts).
//  - The database decides again: app.role_grants(), app.grant_role(), app.revoke_role(). The
//    owner role is never granted or revoked here (FORBIDDEN, DEC109 e), the member must be
//    active (VALIDATION_FAILED on user_id), a repeat is STATE_CONFLICT, RL12 counts both.
//  - The member's email never leaves the database (SEC02); the reason is the owner's own text.
// Framework-free, so integration tests run it as is.
import { enums, parseAdminReason } from "@souq/domain";
import { z } from "zod";
import { requireStaff, type GuardContext } from "../auth/guards.ts";
import type { AppDb, Tx } from "../db/app-client.ts";
import { ApiError } from "../http/errors.ts";
import { enterAdminSession } from "./session.ts";

type Role = enums.Role;

/** contracts RoleGrant. */
export interface RoleGrant {
  id: string;
  user_id: string;
  display_name: string;
  role: Role;
  granted_by: string | null;
  granted_by_name: string | null;
  granted_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  revoked_by_name: string | null;
  reason: string;
  revoke_reason: string | null;
}

export interface AdminContext extends GuardContext {
  db: AppDb;
}

interface GrantRow {
  id: string;
  user_id: string;
  display_name: string;
  role: Role;
  granted_by: string | null;
  granted_by_name: string | null;
  granted_at: Date;
  revoked_at: Date | null;
  revoked_by: string | null;
  revoked_by_name: string | null;
  reason: string;
  revoke_reason: string | null;
}

const COLUMNS = `id, user_id, display_name, role, granted_by, granted_by_name, granted_at, revoked_at,
  revoked_by, revoked_by_name, reason, revoke_reason`;

/** contracts RoleChangeInput: the reason only (unknown fields are BAD_REQUEST). */
export const RoleChangeBody = z.strictObject({ reason: z.string() });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function grantOf(row: GrantRow): RoleGrant {
  return {
    ...row,
    granted_at: row.granted_at.toISOString(),
    revoked_at: row.revoked_at === null ? null : row.revoked_at.toISOString(),
  };
}

/** API100's rows in a transaction that has entered the admin session. */
export async function roleGrantRows(tx: Tx, userId: string | null): Promise<RoleGrant[]> {
  const result = await tx.query<GrantRow>(`select ${COLUMNS} from app.role_grants($1::uuid)`, [
    userId,
  ]);
  return result.rows.map(grantOf);
}

/** API100: the grants and their history, active first; one member's with ?user_id. */
export async function readRoleGrants(
  ctx: AdminContext,
  userId: string | null,
): Promise<RoleGrant[]> {
  const { identity } = await requireStaff(ctx, { ownerOnly: true, reauth: false }, { db: ctx.db });
  if (userId !== null && !UUID.test(userId)) {
    throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: "user_id", code: "invalid" }] });
  }
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  return ctx.db.withActor(identity.claims, ctx.traceId, (tx) => roleGrantRows(tx, userId));
}

function roleOf(role: string): Role {
  if (!(enums.Role as readonly string[]).includes(role)) {
    throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: "role", code: "invalid" }] });
  }
  return role as Role;
}

function reasonOf(input: string): string {
  const reason = parseAdminReason(input);
  if (!reason.ok) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "reason", code: reason.error }],
    });
  }
  return reason.value;
}

/** API101: grants the role (the moderator role only, DEC109 e) and returns the new grant. */
export async function grantRole(
  ctx: AdminContext,
  userId: string,
  role: string,
  input: { reason: string },
): Promise<RoleGrant> {
  const { identity } = await requireStaff(ctx, { ownerOnly: true, reauth: true }, { db: ctx.db });
  const target = roleOf(role);
  if (!UUID.test(userId)) throw new ApiError("NOT_FOUND");
  const reason = reasonOf(input.reason);
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  // DEC72: the whole body may run again; everything goes through tx with the same input.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const created = await tx.query<{ id: string }>(
      "select app.grant_role($1::uuid, $2::public.app_role, $3) as id",
      [userId, target, reason],
    );
    const id = created.rows[0]?.id;
    const grant = (await roleGrantRows(tx, userId)).find((row) => row.id === id);
    if (grant === undefined) throw new ApiError("INTERNAL_ERROR");
    return grant;
  });
}

/** API102: revokes the member's active grant of the role; their admin sessions end (TC67). */
export async function revokeRole(
  ctx: AdminContext,
  userId: string,
  role: string,
  input: { reason: string },
): Promise<void> {
  const { identity } = await requireStaff(ctx, { ownerOnly: true, reauth: true }, { db: ctx.db });
  const target = roleOf(role);
  if (!UUID.test(userId)) throw new ApiError("NOT_FOUND");
  const reason = reasonOf(input.reason);
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.revoke_role($1::uuid, $2::public.app_role, $3)", [
      userId,
      target,
      reason,
    ]);
  });
}
