// API121 and API122 (DEC105): the member's optional WhatsApp number. The logic is in
// lib/whatsapp/whatsapp.ts.
import { appDb } from "../../../../lib/db/app-client";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { readMyWhatsApp, setWhatsApp } from "../../../../lib/whatsapp/whatsapp";

export const dynamic = "force-dynamic";

export const GET = apiHandler("/api/me/whatsapp", async (_request, _context, api) => {
  return ok(
    await readMyWhatsApp({ db: appDb(), traceId: api.traceId, identity: () => api.identity() }),
  );
});

export const PUT = apiHandler("/api/me/whatsapp", async (request, _context, api) => {
  return ok(
    await setWhatsApp(request, {
      db: appDb(),
      traceId: api.traceId,
      identity: () => api.identity(),
    }),
  );
});
