// Task 7.5 (DEC115 w): the reason the member was told for each of their own hidden listings or
// requests, in the transaction of the owner's read. Nothing about a report (BR17).
import { isReportReason, type enums } from "@souq/domain";
import type { Tx } from "../db/app-client.ts";

export async function hiddenReasons(
  tx: Tx,
  type: "listing" | "wanted",
  ids: readonly string[],
): Promise<Map<string, enums.ReportReason>> {
  const reasons = new Map<string, enums.ReportReason>();
  if (ids.length === 0) return reasons;
  const result = await tx.query<{ content_id: string; notice_reason: string | null }>(
    "select content_id, notice_reason from app.my_hidden_content($1, $2::uuid[])",
    [type, ids],
  );
  for (const row of result.rows) {
    if (row.notice_reason !== null && isReportReason(row.notice_reason)) {
      reasons.set(row.content_id, row.notice_reason);
    }
  }
  return reasons;
}
