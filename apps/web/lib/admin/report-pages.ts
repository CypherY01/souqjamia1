// Task 7.3: the server reads of the admin report pages (/admin/reports, /admin/reports/{id}, the
// menu's and the home page's numbers), with each page's states. The admin session was touched by
// requireStaffPage first (lib/admin/pages.ts); every read here runs as the staff member (DEC77).
import { headers } from "next/headers";
import { cache } from "react";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import {
  adminReportCounts,
  adminReportReviewers,
  adminReportRows,
  adminReportsRequest,
  openAdminReport,
  type AdminReportCounts,
  type AdminReportDetail,
  type AdminReportPage,
  type AdminReviewer,
} from "./reports.ts";

export type AdminQueueResult =
  | { kind: "ok"; page: AdminReportPage; counts: AdminReportCounts }
  | { kind: "invalid" }
  | { kind: "failed" };

export type AdminCaseResult =
  | { kind: "ok"; detail: AdminReportDetail; reviewers: AdminReviewer[]; now: Date }
  | { kind: "not_found" }
  | { kind: "failed" };

/** API083 for /admin/reports: one page of the filters with the panel's numbers. */
export async function loadAdminQueue(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<AdminQueueResult> {
  const traceId = traceIdOf(await headers());
  try {
    const request = adminReportsRequest(params);
    return await appDb().withActor(auth.identity.claims, traceId, async (tx) => ({
      kind: "ok" as const,
      page: await adminReportRows(tx, serverEnv().APP_SECRET, request),
      counts: await adminReportCounts(tx),
    }));
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    log.error("admin.reports_page_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}

/** API084 for /admin/reports/{id}: the opening is audited (SEC09), with the owner's reviewers. */
export async function loadAdminCase(auth: SessionAuth, id: string): Promise<AdminCaseResult> {
  const traceId = traceIdOf(await headers());
  const owner = auth.state.roles.includes("owner");
  try {
    return await appDb().withActor(auth.identity.claims, traceId, async (tx) => {
      const detail = await openAdminReport(tx, id);
      const reviewers = owner ? await adminReportReviewers(tx, id) : [];
      // The dialog's hint only (DEC113); app.decide_report decides with app.app_now().
      return { kind: "ok" as const, detail, reviewers, now: new Date() };
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") return { kind: "not_found" };
    log.error("admin.report_case_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}

/** The menu's and the home page's numbers; null when the read fails (the page still shows). */
export const loadAdminCounts = cache(
  async (auth: SessionAuth): Promise<AdminReportCounts | null> => {
    const traceId = traceIdOf(await headers());
    try {
      return await appDb().withActor(auth.identity.claims, traceId, (tx) => adminReportCounts(tx));
    } catch (error) {
      log.error("admin.report_counts_failed", {
        trace_id: traceId,
        error: error instanceof ApiError ? error.code : "unexpected",
      });
      return null;
    }
  },
);
