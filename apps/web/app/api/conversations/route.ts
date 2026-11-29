// API052 (task 5.1, FR30, DEC89): the member's inbox, latest activity first, with a signed cursor
// and two separate counts in meta. API051 (FR29, BR29, DEC10, RL06): starts a conversation on a
// listing or a wanted request, 201 for a new one and 200 for the caller's existing one. Logic in
// lib/conversations/conversations.ts.
import {
  inboxRequest,
  readMyConversations,
  startConversation,
} from "../../../lib/conversations/conversations";
import { appDb } from "../../../lib/db/app-client";
import { serverEnv } from "../../../lib/env";
import { apiHandler } from "../../../lib/http/handler";
import { created, ok } from "../../../lib/http/respond";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/conversations", async (request, _context, api) => {
  const env = serverEnv();
  const page = await readMyConversations(
    {
      db: appDb(),
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      appSecret: env.APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    inboxRequest(new URL(request.url).searchParams),
  );
  return ok(page.items, {
    next_cursor: page.nextCursor,
    conversation_count: page.conversationCount,
    unread_incoming_total: page.unreadIncomingTotal,
  });
});

export const POST = apiHandler("/api/conversations", async (request, _context, api) => {
  const env = serverEnv();
  const result = await startConversation(request, {
    db: appDb(),
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    traceId: api.traceId,
    identity: () => api.identity(),
  });
  return result.created ? created(result.conversation) : ok(result.conversation);
});
