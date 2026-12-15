// Task 6.1: the server read of «صفقاتي» (/account/deals, API067) for the page, with the page's
// states: the list, a bad link (status or cursor) and a failed read.
import { headers } from "next/headers";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import { myDealsRequest, readDeal, readMyDeals, type Deal, type DealPage } from "./deals.ts";

export type MyDealsPageResult =
  { kind: "ok"; page: DealPage } | { kind: "invalid" } | { kind: "failed" };

/** API067 for /account/deals: one page of the filter, or the page's state. */
export async function loadMyDealsPage(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<MyDealsPageResult> {
  const traceId = traceIdOf(await headers());
  const env = serverEnv();
  try {
    return {
      kind: "ok",
      page: await readMyDeals(
        {
          db: appDb(),
          traceId,
          appSecret: env.APP_SECRET,
          supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
          identity: () => Promise.resolve(auth.identity),
        },
        myDealsRequest(params),
      ),
    };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    log.error("deals.page_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}

export type DealPageResult =
  { kind: "ok"; deal: Deal } | { kind: "not_found" } | { kind: "failed" };

/** Task 6.2: API068 for /account/deals/{id}: one deal of the member with its reviews. */
export async function loadDealPage(auth: SessionAuth, id: string): Promise<DealPageResult> {
  const traceId = traceIdOf(await headers());
  const env = serverEnv();
  try {
    return {
      kind: "ok",
      deal: await readDeal(
        {
          db: appDb(),
          traceId,
          supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
          identity: () => Promise.resolve(auth.identity),
        },
        id,
      ),
    };
  } catch (error) {
    // A third party, an unknown or a malformed id: the same 404 (API068).
    if (error instanceof ApiError && error.code === "NOT_FOUND") return { kind: "not_found" };
    log.error("deals.deal_page_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}
