// API057 (task 5.5, FR33, FR34, FR42, BR09, BR33, DEC93, RL08, TC14, TC43, TC73): the buyer's price
// offer card, 201 for a new one and 200 for a retry with the same client_message_id (no
// Idempotency-Key, DEC93 d). A third party, an unknown or a malformed id are the same 404. The
// site takes no payment: an offer is a price agreement only. Logic in lib/offers/offers.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { serverEnv } from "../../../../../lib/env";
import { apiHandler } from "../../../../../lib/http/handler";
import { created, ok } from "../../../../../lib/http/respond";
import { sendOffer } from "../../../../../lib/offers/offers";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/conversations/[id]/offers",
  async (request, routeContext, api) => {
    const env = serverEnv();
    const { id } = await routeContext.params;
    const result = await sendOffer(
      request,
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
    );
    return result.created ? created(result.offer) : ok(result.offer);
  },
);
