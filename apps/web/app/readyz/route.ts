// API106: readiness of the required dependencies, for the hosting platform's probe only.
// Without the right X-Probe-Token the answer is 401 with no details.
import { appDb } from "../../lib/db/app-client";
import { serverEnv } from "../../lib/env";
import { ApiError } from "../../lib/http/errors";
import { clientIp } from "../../lib/http/client-ip";
import { apiHandler } from "../../lib/http/handler";
import { checkReadiness, PROBE_HEADER, probeTokenMatches } from "../../lib/http/readiness";

export const dynamic = "force-dynamic";

export const GET = apiHandler(
  "/readyz",
  async (request, _context, api) => {
    const env = serverEnv();
    if (!probeTokenMatches(request.headers.get(PROBE_HEADER), env.PROBE_TOKEN)) {
      throw new ApiError("UNAUTHENTICATED");
    }
    const readiness = await checkReadiness(env, appDb(), api.traceId);
    // Task 8.3 (SEC07, DEC121): the caller's own address as the rate limits see it, so that
    // pnpm hosted:check can measure TRUSTED_PROXY_HOPS. Only for the holder of PROBE_TOKEN.
    const client_address = clientIp(request.headers.get("x-forwarded-for"), env.TRUSTED_PROXY_HOPS);
    return Response.json(
      { ...readiness, client_address },
      {
        status: readiness.status === "ready" ? 200 : 503,
        headers: { "cache-control": "no-store" },
      },
    );
  },
  { log: false },
);
