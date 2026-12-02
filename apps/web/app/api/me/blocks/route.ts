// API064 (task 5.7, FR63, BR16): the member's private block list, newest first, with a signed
// cursor. Logic in lib/blocks/blocks.ts.
import { blocksRequest, readMyBlocks } from "../../../../lib/blocks/blocks";
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/me/blocks", async (request, _context, api) => {
  const env = serverEnv();
  const page = await readMyBlocks(
    {
      db: appDb(),
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      appSecret: env.APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    blocksRequest(new URL(request.url).searchParams),
  );
  return ok(page.items, { next_cursor: page.nextCursor });
});
