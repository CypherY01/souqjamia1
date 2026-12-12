// API068 (task 6.1, FR66): one deal, for its two parties only (a third party gets the 404 of an
// unknown id). Logic in lib/deals/deals.ts.
import { appDb } from "../../../../lib/db/app-client";
import { readDeal } from "../../../../lib/deals/deals";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>("/api/deals/[id]", async (_request, routeContext, api) => {
  const env = serverEnv();
  const { id } = await routeContext.params;
  const deal = await readDeal(
    {
      db: appDb(),
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    id,
  );
  return ok(deal);
});
