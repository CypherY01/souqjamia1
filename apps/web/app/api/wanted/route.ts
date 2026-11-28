// API042 (task 4.6, FR25, RL04, DEC87): the public search of active wanted requests, and API045
// (FR26, UC08, RL05): publish a wanted request, 201 for a new one and 200 for a logical retry
// with the same Idempotency-Key. The logic is in lib/wanted/public.ts and lib/wanted/manage.ts.
import { appDb } from "../../../lib/db/app-client";
import { serverEnv } from "../../../lib/env";
import { apiHandler } from "../../../lib/http/handler";
import { created, ok } from "../../../lib/http/respond";
import { countSearch, searchLimits } from "../../../lib/listings/limits";
import { createWanted } from "../../../lib/wanted/manage";
import { searchWanted, wantedRequest } from "../../../lib/wanted/public";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/wanted", async (request, _context, api) => {
  const env = serverEnv();
  const db = appDb();
  // Every parameter is checked before anything is counted, so a malformed request costs nothing.
  const { filters, cursor, limit } = wantedRequest(new URL(request.url).searchParams);
  const identity = await api.identity();
  await countSearch(db, api.traceId, searchLimits(env, request.headers, identity?.userId ?? null));
  const page = await searchWanted(
    {
      db,
      traceId: api.traceId,
      appSecret: env.APP_SECRET,
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      claims: identity?.claims ?? null,
    },
    filters,
    cursor,
    limit,
  );
  return ok(page.cards, { next_cursor: page.nextCursor });
});

export const POST = apiHandler("/api/wanted", async (request, _context, api) => {
  const result = await createWanted(request, {
    db: appDb(),
    traceId: api.traceId,
    identity: () => api.identity(),
  });
  return result.created ? created(result.wanted) : ok(result.wanted);
});
