// API058 (task 5.5, FR35, FR36, FR65, BR12, BR13, DEC93, TC15, TC44, TC45): the seller accepts or
// rejects, the buyer withdraws, with expected_version and an Idempotency-Key; 409 on a conflict or
// a past end. Acceptance reserves nothing (FR36). Logic in lib/offers/offers.ts.
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { decideOffer } from "../../../../lib/offers/offers";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const PATCH = apiHandler<Context>("/api/offers/[id]", async (request, routeContext, api) => {
  const env = serverEnv();
  const { id } = await routeContext.params;
  const offer = await decideOffer(
    request,
    {
      db: appDb(),
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    id,
  );
  return ok(offer);
});
