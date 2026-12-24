// API085 (task 7.3, FR67, DEC112 e, RL12): the owner assigns a case to an allowed reviewer, a
// moderator takes it for themselves; received becomes in_review. Logic in lib/admin/reports.ts.
import { AssignBody, assignReport } from "../../../../../../lib/admin/reports";
import { appDb } from "../../../../../../lib/db/app-client";
import { readJson } from "../../../../../../lib/http/body";
import { apiHandler } from "../../../../../../lib/http/handler";
import { ok } from "../../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/admin/reports/[id]/assign",
  async (request, context, api) => {
    const { id } = await context.params;
    const input = await readJson(request, AssignBody);
    return ok(
      await assignReport(
        { db: appDb(), traceId: api.traceId, identity: () => api.identity() },
        id,
        input,
      ),
    );
  },
);
