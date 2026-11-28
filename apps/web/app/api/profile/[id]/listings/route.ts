// API018 (task 4.7, FR14, NFR14, TC80): one page of a public profile's active or sold listings,
// newest or last sold first, or the generic 404 (DEC88 item c). Not counted in RL04 (owner item
// g). Logic in lib/profile/public.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { serverEnv } from "../../../../../lib/env";
import { ApiError } from "../../../../../lib/http/errors";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";
import { profileListingsRequest, readProfileListings } from "../../../../../lib/profile/public";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>(
  "/api/profile/[id]/listings",
  async (request, context, api) => {
    const env = serverEnv();
    const { id } = await context.params;
    const parsed = profileListingsRequest(new URL(request.url).searchParams);
    const identity = await api.identity();
    const page = await readProfileListings(
      {
        db: appDb(),
        traceId: api.traceId,
        appSecret: env.APP_SECRET,
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        claims: identity?.claims ?? null,
      },
      id,
      parsed,
    );
    if (page === null) throw new ApiError("NOT_FOUND");
    return ok(page.cards, { next_cursor: page.nextCursor });
  },
);
