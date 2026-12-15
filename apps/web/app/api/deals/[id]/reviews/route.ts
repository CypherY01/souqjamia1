// API071 (task 6.2, FR47, BR18, DEC16, DEC108, TC19, TC50, TC51): a party of a completed deal
// reviews the other party, once, within 30 days of completion; 201 new, 200 for a retry with the
// same Idempotency-Key. The review shows once both reviewed or 14 days after completion (DEC108
// a); its author sees it at once with that date. Logic in lib/reviews/reviews.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { serverEnv } from "../../../../../lib/env";
import { apiHandler } from "../../../../../lib/http/handler";
import { created, ok } from "../../../../../lib/http/respond";
import { createReview } from "../../../../../lib/reviews/reviews";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/deals/[id]/reviews",
  async (request, routeContext, api) => {
    const env = serverEnv();
    const { id } = await routeContext.params;
    const result = await createReview(
      request,
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
    );
    return result.created ? created(result.review) : ok(result.review);
  },
);
