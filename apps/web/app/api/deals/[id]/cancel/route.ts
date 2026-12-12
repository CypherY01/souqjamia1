// API070 (task 6.1, FR66, DEC33, DEC56, DEC106): either party cancels a pending deal with
// expected_version; the reason comes from the caller, never the body. A block does not stop it.
// Logic in lib/deals/deals.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { changeDeal } from "../../../../../lib/deals/deals";
import { serverEnv } from "../../../../../lib/env";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/deals/[id]/cancel",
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
      "cancel",
    );
    return ok(deal);
  },
);
