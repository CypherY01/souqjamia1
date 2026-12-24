// API074 (task 7.2, FR45, TC76): the member's own reports, newest first, in the reporter's words
// (section 6.3), with a signed cursor bound to the status filter. Logic in lib/reports/reports.ts.
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { myReportsRequest, readMyReports } from "../../../../lib/reports/reports";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/me/reports", async (request, _context, api) => {
  const page = await readMyReports(
    {
      db: appDb(),
      appSecret: serverEnv().APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    myReportsRequest(new URL(request.url).searchParams),
  );
  return ok(page.items, { next_cursor: page.nextCursor });
});
