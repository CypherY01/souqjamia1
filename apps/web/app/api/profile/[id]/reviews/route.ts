// API019 (FR14, FR47, TC80, DEC88, DEC108): one page of the public reviews a profile received, newest
// first, with the count and average derived from them. A review shows once both parties reviewed
// or 14 days after completion (DEC108 a). A hidden or unknown profile is the generic 404 (DEC88
// item c). Logic in lib/profile/public.ts and lib/reviews/reviews.ts.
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
    const reviewsRequest = profileReviewsRequest(new URL(request.url).searchParams);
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
      reviewsRequest,
    );
    if (page === null) throw new ApiError("NOT_FOUND");
    return ok(page.reviews, { next_cursor: page.nextCursor, rating: page.rating });
  },
);
