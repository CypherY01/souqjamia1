// API059 (task 5.6, FR37, FR38, FR42, BR10, BR14, BR34, DEC28, DEC44, DEC94, RL08, TC16, TC46): a
// party's meetup proposal card, 201 for a new one and 200 for a retry with the same
// Idempotency-Key. A third party, an unknown or a malformed id are the same 404. Logic in
// lib/meetups/meetups.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { serverEnv } from "../../../../../lib/env";
import { apiHandler } from "../../../../../lib/http/handler";
import { created, ok } from "../../../../../lib/http/respond";
import { proposeMeetup } from "../../../../../lib/meetups/meetups";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/conversations/[id]/meetups",
  async (request, routeContext, api) => {
    const env = serverEnv();
    const { id } = await routeContext.params;
    const result = await proposeMeetup(
      request,
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
    );
    return result.created ? created(result.meetup) : ok(result.meetup);
  },
);
