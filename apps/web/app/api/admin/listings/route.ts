// API089 (task 7.5, FR54, DEC115 b and c): the listings and whether moderation hides them, for a
// staff member in a live admin session. Logic in lib/admin/content.ts.
import { adminContentRequest, readAdminListings } from "../../../../lib/admin/content";
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/admin/listings", async (request, _context, api) => {
  const page = await readAdminListings(
    {
      db: appDb(),
      appSecret: serverEnv().APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    adminContentRequest(new URL(request.url).searchParams, false),
  );
  return ok(page.items, { next_cursor: page.nextCursor });
});
