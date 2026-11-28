// API017 (task 4.7, FR14, UC04, TC05): a public profile, or the generic 404 (hidden, deleted,
// unknown or a malformed id all look the same, DEC88 item c). /api/profile/me (API016) is its
// own static route, so "me" never reaches this one. Logic in lib/profile/public.ts.
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { ApiError } from "../../../../lib/http/errors";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { readPublicProfile } from "../../../../lib/profile/public";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>("/api/profile/[id]", async (_request, context, api) => {
  const env = serverEnv();
  const { id } = await context.params;
  const identity = await api.identity();
  const profile = await readPublicProfile(
    {
      db: appDb(),
      traceId: api.traceId,
      appSecret: env.APP_SECRET,
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      claims: identity?.claims ?? null,
    },
    id,
  );
  if (profile === null) throw new ApiError("NOT_FOUND");
  return ok(profile);
});
