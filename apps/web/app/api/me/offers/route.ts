// API113 (task 5.5, FR34, FR35, DEC93): the member's sent or received offers, newest first, in
// the state of now, with a signed cursor bound to role and status. Logic in lib/offers/offers.ts.
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { myOffersRequest, readMyOffers } from "../../../../lib/offers/offers";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/me/offers", async (request, _context, api) => {
  const env = serverEnv();
  const page = await readMyOffers(
    {
      db: appDb(),
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      appSecret: env.APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    myOffersRequest(new URL(request.url).searchParams),
  );
  return ok(page.items, { next_cursor: page.nextCursor });
});
