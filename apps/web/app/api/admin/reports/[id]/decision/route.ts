// API086 (task 7.3, FR54, FR67, BR11, BR17, BR36, DEC39, DEC112, DEC113, TC18, TC48, TC57, RL12):
// the decision, its action, the audit and the notices in one transaction, within 5 minutes of a
// password entry and a live admin session. Logic in lib/admin/reports.ts.
import { DecisionBody, decideReport } from "../../../../../../lib/admin/reports";
import { appDb } from "../../../../../../lib/db/app-client";
import { readJson } from "../../../../../../lib/http/body";
import { apiHandler } from "../../../../../../lib/http/handler";
import { ok } from "../../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/admin/reports/[id]/decision",
  async (request, context, api) => {
    const { id } = await context.params;
    const input = await readJson(request, DecisionBody);
    return ok(
      await decideReport(
        { db: appDb(), traceId: api.traceId, identity: () => api.identity() },
        id,
        input,
      ),
    );
  },
);
