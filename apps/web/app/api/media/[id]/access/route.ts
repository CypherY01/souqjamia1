// API041 (task 5.3, FR69, BR26, DEC21, DEC91, TC41): a private link to one image, 60 seconds at
// most, for a party of its conversation. Any refusal is the same 404. The logic is in
// lib/media/access.ts.
import { appDb } from "../../../../../lib/db/app-client";
import { serverEnv } from "../../../../../lib/env";
import { apiHandler } from "../../../../../lib/http/handler";
import { ok } from "../../../../../lib/http/respond";
import { mediaAccess } from "../../../../../lib/media/access";
import { mediaSigner } from "../../../../../lib/media/storage";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler<Context>("/api/media/[id]/access", async (request, context, api) => {
  const { id } = await context.params;
  const access = await mediaAccess(request, id, {
    db: appDb(),
    signer: mediaSigner(serverEnv()),
    traceId: api.traceId,
    identity: () => api.identity(),
  });
  return ok(access);
});
