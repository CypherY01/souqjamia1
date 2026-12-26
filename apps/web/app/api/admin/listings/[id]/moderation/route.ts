// API090 (task 7.5, FR54, BR27, BR36, DEC115, TC35, TC51, TC57, RL12): hides one listing or shows it again,
// within 5 minutes of a password entry and in a live admin session. Logic in lib/admin/content.ts.
import { ContentModerationBody, moderateContent } from "../../../../../../lib/admin/content";
import { appDb } from "../../../../../../lib/db/app-client";
import { readJson } from "../../../../../../lib/http/body";
import { apiHandler } from "../../../../../../lib/http/handler";
import { ok } from "../../../../../../lib/http/respond";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/admin/listings/[id]/moderation",
  async (request, context, api) => {
    const { id } = await context.params;
    const input = await readJson(request, ContentModerationBody);
    return ok(
      await moderateContent(
        { db: appDb(), traceId: api.traceId, identity: () => api.identity() },
        "listing",
        id,
        input,
      ),
    );
  },
);
