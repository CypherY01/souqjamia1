// Task 7.1 (DEC38, DEC109 c): the admin session of the current auth session, kept by the
// database (app.admin_session_touch): started by a password entry within the reauthentication
// window, ended after 8 hours or 30 minutes without an admin request. Every admin page and
// admin API calls it first, in its own transaction, after the staff guard (lib/auth/guards.ts).
import type { AppDb, Tx } from "../db/app-client.ts";
import { ApiError } from "../http/errors.ts";
import type { Identity } from "../auth/identity.ts";
import { reauthDenial } from "../auth/guards.ts";

export type AdminSessionState =
  { state: "live"; startedAt: Date; expiresAt: Date } | { state: "expired" } | { state: "none" };

interface TouchRow {
  state: "live" | "expired" | "none";
  started_at: Date | null;
  expires_at: Date | null;
}

/** Whether this request may start an admin session: a password entry within 5 minutes (DEC38). */
export function mayStartAdminSession(identity: Identity, nowSeconds = Date.now() / 1000): boolean {
  return reauthDenial(identity, nowSeconds) === null;
}

/** Starts or keeps alive the admin session, or says it ended or never started. */
export async function touchAdminSession(tx: Tx, mayStart: boolean): Promise<AdminSessionState> {
  const result = await tx.query<TouchRow>(
    "select state, started_at, expires_at from app.admin_session_touch($1)",
    [mayStart],
  );
  const row = result.rows[0];
  if (row?.state === "live" && row.started_at !== null && row.expires_at !== null) {
    return { state: "live", startedAt: row.started_at, expiresAt: row.expires_at };
  }
  return { state: row?.state === "expired" ? "expired" : "none" };
}

/**
 * For the admin APIs: touches the admin session in its own transaction, so an end it records is
 * committed, then ADMIN_SESSION_EXPIRED unless it is live. The work runs in the next transaction,
 * where the entry point checks the live session again (app.staff_actor, app.staff_read_actor).
 */
export async function enterAdminSession(
  db: AppDb,
  identity: Identity,
  traceId: string,
): Promise<{ startedAt: Date; expiresAt: Date }> {
  const session = await db.withActor(identity.claims, traceId, (tx) =>
    touchAdminSession(tx, mayStartAdminSession(identity)),
  );
  if (session.state !== "live") throw new ApiError("ADMIN_SESSION_EXPIRED");
  return { startedAt: session.startedAt, expiresAt: session.expiresAt };
}
