// API067 (task 6.1, FR66, DEC106): the member's deals as seller and buyer, newest first, in the
// state of now, with a signed cursor bound to the status filter. Logic in lib/deals/deals.ts.
import { appDb } from "../../../../lib/db/app-client";
import { myDealsRequest, readMyDeals } from "../../../../lib/deals/deals";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/me/deals", async (request, _context, api) => {
  const env = serverEnv();
  const page = await readMyDeals(
    {
      db: appDb(),
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      appSecret: env.APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    myDealsRequest(new URL(request.url).searchParams),
  );
  return ok(page.items, { next_cursor: page.nextCursor });
});
