// Task 7.4: the server reads of /admin/accounts and /admin/accounts/{id}, with each page's
// states. The admin session was touched by requireStaffPage first (lib/admin/pages.ts); every
// read here runs as the staff member (DEC77). The searched text is never logged.
import { headers } from "next/headers";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import {
  adminAccountRows,
  adminAccountsRequest,
  openAdminAccount,
  type AdminAccountDetail,
  type AdminAccountPage,
} from "./accounts.ts";

export type AdminAccountsResult =
  | { kind: "ok"; page: AdminAccountPage }
  | { kind: "too_short" }
  | { kind: "invalid" }
  | { kind: "failed" };

export type AdminAccountResult =
  | { kind: "ok"; detail: AdminAccountDetail; now: Date }
  | { kind: "not_found" }
  | { kind: "failed" };

function logFailure(event: string, traceId: string, error: unknown): void {
  log.error(event, {
    trace_id: traceId,
    error: error instanceof ApiError ? error.code : "unexpected",
  });
}

/** API087 for /admin/accounts: one page of the search or of the restricted accounts. */
export async function loadAdminAccounts(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<AdminAccountsResult> {
  const traceId = traceIdOf(await headers());
  try {
    const request = adminAccountsRequest(params);
    const owner = auth.state.roles.includes("owner");
    return await appDb().withActor(auth.identity.claims, traceId, async (tx) => ({
      kind: "ok" as const,
      page: await adminAccountRows(tx, serverEnv().APP_SECRET, owner, request),
    }));
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === "VALIDATION_FAILED") return { kind: "too_short" };
      if (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST") {
        return { kind: "invalid" };
      }
    }
    logFailure("admin.accounts_page_failed", traceId, error);
    return { kind: "failed" };
  }
}

/** One member for /admin/accounts/{id}: the opening is audited (SEC09, DEC114 d). */
export async function loadAdminAccount(
  auth: SessionAuth,
  id: string,
  allHistory: boolean,
): Promise<AdminAccountResult> {
  const traceId = traceIdOf(await headers());
  try {
    return await appDb().withActor(auth.identity.claims, traceId, async (tx) => ({
      kind: "ok" as const,
      detail: await openAdminAccount(tx, id, {
        supabaseUrl: serverEnv().NEXT_PUBLIC_SUPABASE_URL,
        allHistory,
      }),
      // The form's hint only (DEC113); app.act_on_account decides with app.app_now().
      now: new Date(),
    }));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") return { kind: "not_found" };
    logFailure("admin.account_page_failed", traceId, error);
    return { kind: "failed" };
  }
}
