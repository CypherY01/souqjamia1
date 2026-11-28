// API044 (task 4.6, FR27): one status tab of the member's own wanted requests, the state now
// (DEC87), newest first by the tab's time, with a signed cursor bound to the tab. Logic in
// lib/wanted/manage.ts.
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { myWantedRequest, readMyWanted } from "../../../../lib/wanted/manage";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/me/wanted", async (request, _context, api) => {
  const page = await readMyWanted(
    {
      db: appDb(),
      appSecret: serverEnv().APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    myWantedRequest(new URL(request.url).searchParams),
  );
  return ok(page.items, { next_cursor: page.nextCursor });
});
