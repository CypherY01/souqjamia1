// API087 (task 7.4, FR54, FR77, DEC114 a to c): the members a staff member may find, by a part of
// the name, the profile link or id, or the whole email (the owner role only); without a search,
// the suspended and banned accounts only. No email in the rows and no export. Logic in
// lib/admin/accounts.ts.
import { adminAccountsRequest, readAdminAccounts } from "../../../../lib/admin/accounts";
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/admin/accounts", async (request, _context, api) => {
  const page = await readAdminAccounts(
    {
      db: appDb(),
      appSecret: serverEnv().APP_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    },
    adminAccountsRequest(new URL(request.url).searchParams),
  );
  return ok(page.items, { next_cursor: page.nextCursor });
});
