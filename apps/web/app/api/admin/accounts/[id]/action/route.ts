// API088 (task 7.4, FR77, FR78, FR79, BR11, BR36, DEC39, DEC53, DEC57, DEC113, DEC114, TC57, TC67,
// RL12): warns, suspends, bans or lifts, within 5 minutes of a password entry and a live admin
// session. Logic in lib/admin/accounts.ts.
import { AccountActionBody, actOnAccount } from "../../../../../../lib/admin/accounts";
import { appDb } from "../../../../../../lib/db/app-client";
import { readJson } from "../../../../../../lib/http/body";
import { apiHandler } from "../../../../../../lib/http/handler";
import { ok } from "../../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/admin/accounts/[id]/action",
  async (request, context, api) => {
    const { id } = await context.params;
    const input = await readJson(request, AccountActionBody);
    return ok(
      await actOnAccount(
        { db: appDb(), traceId: api.traceId, identity: () => api.identity() },
        id,
        input,
      ),
    );
  },
);
