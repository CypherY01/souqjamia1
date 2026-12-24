// API073 (task 7.2, FR43, FR45, BR17, RL10, DEC43, DEC60, DEC110, TC18, TC48): the session member
// reports a target they see; 202 for a new report, 200 for the same target within 24 hours
// (DEC110 b) or a retry with the same Idempotency-Key. No notice to anyone (BR17). Logic in
// lib/reports/reports.ts.
import { appDb } from "../../../lib/db/app-client";
import { apiHandler } from "../../../lib/http/handler";
import { accepted, ok } from "../../../lib/http/respond";
import { createReport } from "../../../lib/reports/reports";

export const dynamic = "force-dynamic";

export const POST = apiHandler("/api/reports", async (request, _context, api) => {
  const result = await createReport(request, {
    db: appDb(),
    traceId: api.traceId,
    identity: () => api.identity(),
  });
  return result.created ? accepted(result.receipt) : ok(result.receipt);
});
