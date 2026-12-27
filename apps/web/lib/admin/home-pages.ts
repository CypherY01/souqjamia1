// Task m3 (DEC117 d): the server reads of /admin and of the numbers the other admin pages share.
// The admin session was touched by requireStaffPage first (lib/admin/pages.ts).
import { headers } from "next/headers";
import { cache } from "react";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import { adminHomeCounts, type AdminHomeCounts } from "./home.ts";
import { adminReportRows, type AdminReportSummary } from "./reports.ts";

/** DEC117 d: how many of the oldest open cases the home page shows. */
const OLDEST_SHOWN = 3;

/** Once per request for the layout and the page; null when the read fails (the page still shows). */
export const loadAdminHomeCounts = cache(
  async (auth: SessionAuth): Promise<AdminHomeCounts | null> => {
    const traceId = traceIdOf(await headers());
    try {
      return await appDb().withActor(auth.identity.claims, traceId, (tx) => adminHomeCounts(tx));
    } catch (error) {
      log.error("admin.home_counts_failed", {
        trace_id: traceId,
        error: error instanceof ApiError ? error.code : "unexpected",
      });
      return null;
    }
  },
);

/** The first three of API083's open queue, oldest first; null when the read fails. */
export async function loadOldestReports(auth: SessionAuth): Promise<AdminReportSummary[] | null> {
  const traceId = traceIdOf(await headers());
  try {
    const page = await appDb().withActor(auth.identity.claims, traceId, (tx) =>
      adminReportRows(tx, serverEnv().APP_SECRET, {
        status: null,
        assigned: "any",
        cursor: null,
        limit: OLDEST_SHOWN,
      }),
    );
    return page.items;
  } catch (error) {
    log.error("admin.home_reports_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return null;
  }
}
