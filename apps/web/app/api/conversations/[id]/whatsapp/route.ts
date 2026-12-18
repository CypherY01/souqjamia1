// API123 (DEC105 b, c, e): the seller's wa.me link for the buyer of this conversation, rechecked
// at each request; anything else is the same 404. Logic in lib/whatsapp/whatsapp.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";
import { whatsAppLink } from "../../../../../lib/whatsapp/whatsapp";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>(
  "/api/conversations/[id]/whatsapp",
  async (_request, context, api) => {
    const { id } = await context.params;
    return ok(
      await whatsAppLink({ db: appDb(), traceId: api.traceId, identity: () => api.identity() }, id),
    );
  },
);
