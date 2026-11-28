// API019 (task 4.7, FR14, TC05): the structure only. No review exists before task 6.2, so the page
// is empty with rating {count: 0, average: null} («بائع جديد»), and any cursor is INVALID_CURSOR.
// A hidden or unknown profile is the generic 404 (DEC88 item c). Logic in lib/profile/public.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { serverEnv } from "../../../../../lib/env";
import { ApiError } from "../../../../../lib/http/errors";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";
import { profileReviewsRequest, readProfileReviews } from "../../../../../lib/profile/public";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler<Context>(
  "/api/profile/[id]/reviews",
  async (request, context, api) => {
    const env = serverEnv();
    const { id } = await context.params;
    const { cursor } = profileReviewsRequest(new URL(request.url).searchParams);
    const identity = await api.identity();
    const page = await readProfileReviews(
      {
        db: appDb(),
        traceId: api.traceId,
        appSecret: env.APP_SECRET,
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        claims: identity?.claims ?? null,
      },
      id,
      cursor,
    );
    if (page === null) throw new ApiError("NOT_FOUND");
    return ok(page.reviews, { next_cursor: page.nextCursor, rating: page.rating });
  },
);
