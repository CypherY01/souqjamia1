// API060 (task 5.6, FR39, FR65, BR34, DEC39, DEC94, TC16, TC47): the recipient accepts or
// rejects a proposal before its time, either party cancels (late from one hour before), with
// expected_version and an Idempotency-Key; 409 on a conflict. Logic in lib/meetups/meetups.ts.
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { decideMeetup } from "../../../../lib/meetups/meetups";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const PATCH = apiHandler<Context>(
  "/api/meetups/[id]",
  async (request, routeContext, api) => {
    const env = serverEnv();
    const { id } = await routeContext.params;
    const meetup = await decideMeetup(
      request,
      {
        db: appDb(),
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        traceId: api.traceId,
        identity: () => api.identity(),
      },
      id,
    );
    return ok(meetup);
  },
);
