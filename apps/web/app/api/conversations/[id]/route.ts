// API053 (task 5.1, FR28, FR32, DEC11, TC12): one conversation of the session member with its
// context and capabilities; a third party, an unknown or a malformed id are the same 404. Logic
// in lib/conversations/conversations.ts.
import { readConversation } from "../../../../lib/conversations/conversations";
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>(
  "/api/conversations/[id]",
  async (_request, context, api) => {
    const env = serverEnv();
    const { id } = await context.params;
    const conversation = await readConversation(
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
    );
    return ok(conversation);
  },
);
