// API120 (task 5.4, DEC92): a two-minute token for our private Realtime channels only (role
// souq_realtime). POST with CSRF and Origin like every mutation, Cache-Control: no-store. The
// response body is never logged. Logic in lib/realtime/token.ts.
import { appDb } from "../../../../lib/db/app-client";
import { serverEnv } from "../../../../lib/env";
import { apiHandler } from "../../../../lib/http/handler";
import { ok } from "../../../../lib/http/respond";
import { issueRealtimeToken } from "../../../../lib/realtime/token";

export const dynamic = "force-dynamic";

export const POST = apiHandler("/api/realtime/token", async (_request, _context, api) => {
  const env = serverEnv();
  return ok(
    await issueRealtimeToken({
      db: appDb(),
      jwtSecret: env.SUPABASE_JWT_SECRET,
      traceId: api.traceId,
      identity: () => api.identity(),
    }),
  );
});
