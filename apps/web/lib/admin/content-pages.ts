// Task 7.5: the server reads of /admin/content and /admin/content/{type}/{id}, with each page's
// states, and the public pages' «راجع في الإدارة» (DEC115 s). The admin session was touched by
// requireStaffPage first (lib/admin/pages.ts); every read runs as the staff member (DEC77).
import { headers } from "next/headers";
import type { ContentType } from "@souq/domain";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { pageSession } from "../auth/page.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import {
  adminContentRequest,
  adminContentRows,
  moderatableTargets,
  openAdminContent,
  type AdminContentDetail,
  type AdminContentPage,
} from "./content.ts";

export type AdminContentListResult =
  { kind: "ok"; page: AdminContentPage } | { kind: "invalid" } | { kind: "failed" };

export type AdminContentResult =
  { kind: "ok"; detail: AdminContentDetail } | { kind: "not_found" } | { kind: "failed" };

function logFailure(event: string, traceId: string, error: unknown): void {
  log.error(event, {
    trace_id: traceId,
    error: error instanceof ApiError ? error.code : "unexpected",
  });
}

/** One page of the chosen tab and filter. */
export async function loadAdminContents(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<AdminContentListResult> {
  const traceId = traceIdOf(await headers());
  try {
    const request = adminContentRequest(params, true);
    return await appDb().withActor(auth.identity.claims, traceId, async (tx) => ({
      kind: "ok" as const,
      page: await adminContentRows(tx, serverEnv().APP_SECRET, request),
    }));
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    logFailure("admin.contents_page_failed", traceId, error);
    return { kind: "failed" };
  }
}

/** One content: the opening is audited (SEC09, DEC115 m). */
export async function loadAdminContent(
  auth: SessionAuth,
  type: string,
  id: string,
): Promise<AdminContentResult> {
  const traceId = traceIdOf(await headers());
  try {
    return await appDb().withActor(auth.identity.claims, traceId, async (tx) => ({
      kind: "ok" as const,
      detail: await openAdminContent(tx, type, id, serverEnv().NEXT_PUBLIC_SUPABASE_URL),
    }));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") return { kind: "not_found" };
    logFailure("admin.content_page_failed", traceId, error);
    return { kind: "failed" };
  }
}

/**
 * DEC115 s: the targets of a public page that its reader may act on as staff. Nothing is read for
 * a guest or a member without a role; a failed read leaves «أبلغ» in place.
 */
export async function pageModeratable(
  type: ContentType | "user",
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  const auth = await pageSession();
  if (auth === null || auth.state.roles.length === 0 || ids.length === 0) return new Set();
  const traceId = traceIdOf(await headers());
  try {
    return new Set(
      await appDb().withActor(auth.identity.claims, traceId, (tx) =>
        moderatableTargets(tx, type, ids),
      ),
    );
  } catch (error) {
    logFailure("admin.moderatable_read_failed", traceId, error);
    return new Set();
  }
}
