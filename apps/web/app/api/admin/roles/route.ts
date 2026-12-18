// API100 (task 7.1, FR77, DEC29, DEC109): the role grants and their history, for the owner role
// only (platform_owner), within a live admin session. Logic in lib/admin/roles.ts.
import { readRoleGrants } from "../../../../lib/admin/roles";
import { appDb } from "../../../../lib/db/app-client";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/admin/roles", async (request, _context, api) => {
  const userId = new URL(request.url).searchParams.get("user_id");
  const grants = await readRoleGrants(
    { db: appDb(), traceId: api.traceId, identity: () => api.identity() },
    userId === null || userId === "" ? null : userId,
  );
  return ok(grants);
});
