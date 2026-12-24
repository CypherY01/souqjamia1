// Task 7.2: the server read of «بلاغاتي» (/account/reports, API074) for the page, with the page's
// states: the list, a bad link (status or cursor) and a failed read.
import { headers } from "next/headers";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import { myReportsRequest, readMyReports, type MyReportPage } from "./reports.ts";

export type MyReportsPageResult =
  { kind: "ok"; page: MyReportPage } | { kind: "invalid" } | { kind: "failed" };

/** API074 for /account/reports: one page of the filter, or the page's state. */
export async function loadMyReportsPage(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<MyReportsPageResult> {
  const traceId = traceIdOf(await headers());
  try {
    return {
      kind: "ok",
      page: await readMyReports(
        {
          db: appDb(),
          traceId,
          appSecret: serverEnv().APP_SECRET,
          identity: () => Promise.resolve(auth.identity),
        },
        myReportsRequest(params),
      ),
    };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    log.error("reports.page_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}
