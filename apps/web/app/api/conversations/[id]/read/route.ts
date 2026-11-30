// API056 (task 5.2, FR64, BR31, DEC13, TC39): the session member's read cursor, the greater of the
// old one and through_seq (or last_seq with mark_all), never beyond the committed last message. A
// third party, an unknown or a malformed id are the same 404. Logic in
// lib/conversations/messages.ts.
import { markRead } from "../../../../../lib/conversations/messages";
import { appDb } from "../../../../../lib/db/app-client";
import { serverEnv } from "../../../../../lib/env";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/conversations/[id]/read",
  async (request, routeContext, api) => {
    const env = serverEnv();
    const { id } = await routeContext.params;
    const result = await markRead(
      request,
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
    );
    return ok(result);
  },
);
