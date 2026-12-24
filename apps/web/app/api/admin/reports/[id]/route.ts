// API084 (task 7.3, FR54, FR67, SEC09, TC57, TC76, DEC112 y): one case with its limited evidence,
// for a staff member who may review it (else NOT_FOUND); each opening is audited. Logic in
// lib/admin/reports.ts.
import { readAdminReport } from "../../../../../lib/admin/reports";
import { appDb } from "../../../../../lib/db/app-client";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>(
  "/api/admin/reports/[id]",
  async (_request, context, api) => {
    const { id } = await context.params;
    return ok(
      await readAdminReport(
        { db: appDb(), traceId: api.traceId, identity: () => api.identity() },
        id,
      ),
    );
  },
);
