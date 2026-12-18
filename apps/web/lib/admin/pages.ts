// Task 7.1 (DEC29, DEC38, DEC109 c and h): the admin pages' session. A guest or a restricted
// account goes where every member page sends it (requireMemberPage); a member without a role,
// or without the owner role on an owner page, gets the generic 404, so the panel is not
// revealed; a staff member who must finish their account (email, terms) is told so. Then the
// admin session of this auth session (app.admin_session_touch), once per request for the layout
// and the page: live, or a gate that asks for the password (none or expired).
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { memberDenial, staffDenial, type SessionAuth } from "../auth/guards.ts";
import { requireMemberPage } from "../auth/page.ts";
import { appDb } from "../db/app-client.ts";
import { traceIdOf } from "../http/trace.ts";
import { routes } from "../routes.ts";
import { mayStartAdminSession, touchAdminSession, type AdminSessionState } from "./session.ts";

export type AdminPageState =
  | { kind: "blocked"; auth: SessionAuth }
  | { kind: "gate"; auth: SessionAuth; expired: boolean }
  | { kind: "live"; auth: SessionAuth; startedAt: Date; expiresAt: Date };

const adminSession = cache(async (auth: SessionAuth): Promise<AdminSessionState> => {
  const traceId = traceIdOf(await headers());
  return appDb().withActor(auth.identity.claims, traceId, (tx) =>
    touchAdminSession(tx, mayStartAdminSession(auth.identity)),
  );
});

/** An admin page: 404 without the role, otherwise its admin session state. */
export async function requireStaffPage(
  path: string = routes.admin.home,
  ownerOnly = false,
): Promise<AdminPageState> {
  const auth = await requireMemberPage(path);
  const denial = staffDenial(auth.state, ownerOnly);
  if (denial === "FORBIDDEN") notFound();
  if (denial !== null || memberDenial(auth.state) !== null) return { kind: "blocked", auth };
  const session = await adminSession(auth);
  if (session.state === "live") {
    return { kind: "live", auth, startedAt: session.startedAt, expiresAt: session.expiresAt };
  }
  return { kind: "gate", auth, expired: session.state === "expired" };
}
