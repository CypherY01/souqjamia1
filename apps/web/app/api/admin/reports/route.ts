// API083 (task 7.3, FR54, FR67, DEC112 d and l): the report queue of the session's staff member:
// the open cases oldest first by default, a closed status newest first, with a signed cursor bound
// to the filters. No public browser of member conversations (chapter 02). Logic in
// lib/admin/reports.ts.
import { adminReportsRequest, readAdminReports } from "../../../../lib/admin/reports";
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/admin/reports", async (request, _context, api) => {
  const page = await readAdminReports(
    {
      db: appDb(),
      appSecret: serverEnv().APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    adminReportsRequest(new URL(request.url).searchParams),
  );
  return ok(page.items, { next_cursor: page.nextCursor });
});
