// Task 7.4 (DEC114 m, BR17, DEC77): the reason the session's own member was told for the suspension
// or ban that runs now, for /restricted: one of the member reasons, by name only. app.my_restriction
// returns nothing else: no staff reason, no reviewer, nothing about a report. null for an account
// that is not restricted, or whose restriction has no recorded reason. Framework-free.
import { isReportReason, type enums } from "@souq/domain";
import type { Identity } from "../auth/identity.ts";
import type { AppDb } from "../db/app-client.ts";

export async function loadRestrictionReason(
  db: AppDb,
  identity: Identity,
  traceId: string,
): Promise<enums.ReportReason | null> {
  const result = await db.withActor(identity.claims, traceId, (tx) =>
    tx.query<{ notice_reason: string | null }>("select notice_reason from app.my_restriction()"),
  );
  const reason = result.rows[0]?.notice_reason ?? null;
  return reason !== null && isReportReason(reason) ? reason : null;
}
