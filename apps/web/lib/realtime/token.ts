// API120 (task 5.4, DEC92): the Realtime-only token. The browser never gets the Supabase Auth
// token (HttpOnly cookies, task 3.1); it gets this one instead:
//   role souq_realtime  PostgREST cannot switch to it (authenticator is not a member), Storage
//                       and Auth refuse it, and /api/* reads the session from cookies only. So
//                       it is good for joining our private Realtime channels and nothing else.
//   sub, session_id     sub is realtime:{member id}, never the bare user id: Supabase Auth reads a
//                       token with a real user id in sub and a live session as that member's
//                       (it does not check role or aud), and refuses a sub that is not a UUID.
//                       The channel policy (app.realtime_topic_allowed) checks the member and
//                       the session again at every join and renewal.
//   exp                 two minutes; the browser renews it 30 seconds before (DEC92).
// No email, amr or aal. The token is never logged and never stored by the browser outside memory.
import { createHmac } from "node:crypto";
import { requireMember, type GuardContext } from "../auth/guards.ts";
import type { AppDb } from "../db/app-client.ts";

/** DEC92: two minutes. */
export const REALTIME_TOKEN_SECONDS = 120;
export const REALTIME_ROLE = "souq_realtime";
export const REALTIME_AUDIENCE = "realtime";

export interface RealtimeTokenContext extends GuardContext {
  db: AppDb;
  jwtSecret: string;
  /** Seconds since the epoch; tests pass a fixed time. */
  now?: () => number;
}

export interface RealtimeToken {
  token: string;
  expires_at: string;
  user_id: string;
}

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** HS256, the algorithm Realtime verifies the project's JWT secret with. */
export function signRealtimeToken(
  claims: { sub: string; session_id: string; iat: number; exp: number },
  secret: string,
): string {
  const header = base64url({ alg: "HS256", typ: "JWT" });
  const payload = base64url({
    sub: `realtime:${claims.sub}`,
    session_id: claims.session_id,
    role: REALTIME_ROLE,
    aud: REALTIME_AUDIENCE,
    iat: claims.iat,
    exp: claims.exp,
  });
  const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

/**
 * API120: an active member (the member guard, then app.realtime_token_grant: the same checks as
 * every member write and DEC92's 120 tokens per session and hour) gets a two-minute token.
 */
export async function issueRealtimeToken(ctx: RealtimeTokenContext): Promise<RealtimeToken> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const grant = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ user_id: string; session_id: string }>(
      "select g.user_id, g.session_id from app.realtime_token_grant() g",
    );
    return result.rows[0];
  });
  if (grant === undefined) throw new Error("app.realtime_token_grant returned no row");
  const iat = Math.floor((ctx.now ?? (() => Date.now() / 1000))());
  const exp = iat + REALTIME_TOKEN_SECONDS;
  return {
    token: signRealtimeToken(
      { sub: grant.user_id, session_id: grant.session_id, iat, exp },
      ctx.jwtSecret,
    ),
    expires_at: new Date(exp * 1000).toISOString(),
    user_id: grant.user_id,
  };
}
