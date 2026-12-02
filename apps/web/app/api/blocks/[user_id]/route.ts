// API062 and API063 (task 5.7, FR44, FR63, FR79, BR30, DEC12, DEC39, DEC95): block a member the
// caller has a conversation with, and remove the caller's own block, both 204 and idempotent.
// Logic in lib/blocks/blocks.ts.
import { blockMember, unblockMember, type BlocksContext } from "../../../../lib/blocks/blocks";
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler, type ApiContext } from "../../../../lib/http/handler";
import { noContent } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ user_id: string }> };

function contextOf(api: ApiContext): BlocksContext {
  const env = serverEnv();
  return {
    db: appDb(),
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    appSecret: env.APP_SECRET,
    traceId: api.traceId,
    identity: () => api.identity(),
  };
}

export const PUT = apiHandler<Context>("/api/blocks/[user_id]", async (_request, context, api) => {
  await blockMember(contextOf(api), (await context.params).user_id);
  return noContent();
});

export const DELETE = apiHandler<Context>(
  "/api/blocks/[user_id]",
  async (_request, context, api) => {
    await unblockMember(contextOf(api), (await context.params).user_id);
    return noContent();
  },
);
