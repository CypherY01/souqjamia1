// API118 (task 7.5, FR54, DEC115 e, y and k, TC57, RL12): resets a member's name or removes their
// avatar, within 5 minutes of a password entry and in a live admin session. Logic in
// lib/admin/content.ts.
import { moderateProfile, ProfileModerationBody } from "../../../../../../lib/admin/content";
import { appDb } from "../../../../../../lib/db/app-client";
import { readJson } from "../../../../../../lib/http/body";
import { apiHandler } from "../../../../../../lib/http/handler";
import { ok } from "../../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/admin/profiles/[id]/moderation",
  async (request, context, api) => {
    const { id } = await context.params;
    const input = await readJson(request, ProfileModerationBody);
    return ok(
      await moderateProfile(
        { db: appDb(), traceId: api.traceId, identity: () => api.identity() },
        id,
        input,
      ),
    );
  },
);
