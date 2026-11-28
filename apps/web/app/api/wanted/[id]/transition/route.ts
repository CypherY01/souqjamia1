// API047 (task 4.6, FR27, BR37, DEC19, DEC87, TC38): found, close or reopen one wanted request of
// the member, with expected_version. Logic in lib/wanted/manage.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";
import { transitionWanted } from "../../../../../lib/wanted/manage";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/wanted/[id]/transition",
  async (request, context, api) => {
    const { id } = await context.params;
    const wanted = await transitionWanted(request, id, {
      db: appDb(),
      traceId: api.traceId,
      identity: () => api.identity(),
    });
    return ok(wanted);
  },
);
