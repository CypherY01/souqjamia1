// API075 (task 7.2, FR45, TC76): one of the member's reports; another member's or an unknown id
// is NOT_FOUND. Logic in lib/reports/reports.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";
import { readMyReport } from "../../../../../lib/reports/reports";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>(
  "/api/me/reports/[id]",
  async (_request, routeContext, api) => {
    const { id } = await routeContext.params;
    const report = await readMyReport(
      { db: appDb(), traceId: api.traceId, identity: () => api.identity() },
      id,
    );
    return ok(report);
  },
);
