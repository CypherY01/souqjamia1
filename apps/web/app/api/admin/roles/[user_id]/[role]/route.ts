// API101 and API102 (task 7.1, FR77, DEC29, DEC109 e and f, SEC02, TC57, TC67, RL12): the owner
// grants or revokes the moderator role, with a reason, within 5 minutes of a password entry and
// a live admin session. Logic in lib/admin/roles.ts.
import {
  grantRole,
  revokeRole,
  RoleChangeBody,
  type AdminContext,
} from "../../../../../../lib/admin/roles";
import { appDb } from "../../../../../../lib/db/app-client";
import { readJson } from "../../../../../../lib/http/body";
import { apiHandler, type ApiContext } from "../../../../../../lib/http/handler";
import { noContent, ok } from "../../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ user_id: string; role: string }> };

function contextOf(api: ApiContext): AdminContext {
  return { db: appDb(), traceId: api.traceId, identity: () => api.identity() };
}

export const PUT = apiHandler<Context>(
  "/api/admin/roles/[user_id]/[role]",
  async (request, context, api) => {
    const { user_id: userId, role } = await context.params;
    const input = await readJson(request, RoleChangeBody);
    return ok(await grantRole(contextOf(api), userId, role, input));
  },
);

export const DELETE = apiHandler<Context>(
  "/api/admin/roles/[user_id]/[role]",
  async (request, context, api) => {
    const { user_id: userId, role } = await context.params;
    const input = await readJson(request, RoleChangeBody);
    await revokeRole(contextOf(api), userId, role, input);
    return noContent();
  },
);
