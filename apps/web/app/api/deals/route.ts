// API066 (task 6.1, FR66, BR30, BR35, DEC33, DEC40, DEC106, TC36, TC78): the seller records the
// deal of a conversation with its own confirmation; 201 new, 200 for a retry with the same
// Idempotency-Key. The context comes from the conversation (DEC33). Logic in lib/deals/deals.ts.
import { appDb } from "../../../lib/db/app-client";
import { createDeal } from "../../../lib/deals/deals";
import { serverEnv } from "../../../lib/env";
import { apiHandler } from "../../../lib/http/handler";
import { created, ok } from "../../../lib/http/respond";

export const dynamic = "force-dynamic";

export const POST = apiHandler("/api/deals", async (request, _context, api) => {
  const env = serverEnv();
  const result = await createDeal(request, {
    db: appDb(),
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    traceId: api.traceId,
    identity: () => api.identity(),
  });
  return result.created ? created(result.deal) : ok(result.deal);
});
