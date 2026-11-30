// API054 (task 5.2, FR31, FR64, BR31, TC12, TC39): a page of a conversation's messages, ordered by
// message_seq, with the committed last_seq. API055 (FR31, FR41, DEC14, DEC90, RL07, TC13, TC40):
// sends a text or image message (task 5.3, FR69, DEC91), 201 for a new one and 200 for a retry
// with the same client_message_id. Each image carries a 60-second private link. A
// third party, an unknown or a malformed id are the same 404. Logic in
// lib/conversations/messages.ts.
import { appDb } from "../../../../../lib/db/app-client";
import {
  messagesRequest,
  readMessages,
  sendMessage,
} from "../../../../../lib/conversations/messages";
import { serverEnv } from "../../../../../lib/env";
import { apiHandler } from "../../../../../lib/http/handler";
import { created, ok } from "../../../../../lib/http/respond";
import { mediaSigner } from "../../../../../lib/media/storage";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>(
  "/api/conversations/[id]/messages",
  async (request, routeContext, api) => {
    const env = serverEnv();
    const { id } = await routeContext.params;
    const page = await readMessages(
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        signer: mediaSigner(env),
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
      messagesRequest(new URL(request.url).searchParams),
    );
    return ok(page.items, { last_seq: page.lastSeq, has_more: page.hasMore });
  },
);

export const POST = apiHandler<Context>(
  "/api/conversations/[id]/messages",
  async (request, routeContext, api) => {
    const env = serverEnv();
    const { id } = await routeContext.params;
    const result = await sendMessage(
      request,
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
    );
    return result.created ? created(result.message) : ok(result.message);
  },
);
