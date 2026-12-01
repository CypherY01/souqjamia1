// Task 5.5: the server reads of «عروضي» (/account/offers, API113) for the page, with the page's
// states: the list, a bad link (role, status or cursor) and a failed read.
import { headers } from "next/headers";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import { myOffersRequest, readMyOffers, type OfferPage } from "./offers.ts";

export type MyOffersPageResult =
  { kind: "ok"; page: OfferPage } | { kind: "invalid" } | { kind: "failed" };

/** API113 for /account/offers: one page of the tab and filter, or the page's state. */
export async function loadMyOffersPage(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<MyOffersPageResult> {
  const traceId = traceIdOf(await headers());
  const env = serverEnv();
  try {
    return {
      kind: "ok",
      page: await readMyOffers(
        {
          db: appDb(),
          traceId,
          appSecret: env.APP_SECRET,
          supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
          identity: () => Promise.resolve(auth.identity),
        },
        myOffersRequest(params),
      ),
    };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    log.error("offers.page_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}
