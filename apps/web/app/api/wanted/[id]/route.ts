// API043 (task 4.6, FR25): a public wanted request with its requester and the reader's
// capabilities, or the generic 404 (hidden, a restricted requester's, unknown or a malformed id
// all look the same). API046 (FR27, DEC87, TC10): the requester edits an active, visible request
// with expected_version. Logic in lib/wanted/public.ts and lib/wanted/manage.ts.
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { ApiError } from "../../../../lib/http/errors";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { updateWanted } from "../../../../lib/wanted/manage";
import { readPublicWanted } from "../../../../lib/wanted/public";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>("/api/wanted/[id]", async (_request, context, api) => {
  const env = serverEnv();
  const { id } = await context.params;
  const identity = await api.identity();
  const wanted = await readPublicWanted(
    {
      db: appDb(),
      traceId: api.traceId,
      appSecret: env.APP_SECRET,
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      claims: identity?.claims ?? null,
    },
    id,
  );
  if (wanted === null) throw new ApiError("NOT_FOUND");
  return ok(wanted);
});

export const PATCH = apiHandler<Context>("/api/wanted/[id]", async (request, context, api) => {
  const { id } = await context.params;
  const wanted = await updateWanted(request, id, {
    db: appDb(),
    traceId: api.traceId,
    identity: () => api.identity(),
  });
  return ok(wanted);
});
