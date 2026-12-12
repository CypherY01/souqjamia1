// API069 (task 6.1, FR66, DEC16, DEC33, DEC106, TC36): the buyer confirms a pending deal with
// expected_version; it completes it (an active listing becomes sold, an active request found).
// Past seven days: 422 DEADLINE_PASSED. A block does not stop it (DEC12). Logic in lib/deals/deals.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { changeDeal } from "../../../../../lib/deals/deals";
import { serverEnv } from "../../../../../lib/env";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/deals/[id]/confirm",
  async (request, routeContext, api) => {
    const env = serverEnv();
    const { id } = await routeContext.params;
    const deal = await changeDeal(
      request,
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
      "confirm",
    );
    return ok(deal);
  },
);
