// Task 4.6: the wanted reads of server pages: /wanted, /wanted/{id}, the home page section, and the
// requester's /account/wanted and edit page. Each outcome is a state of the page (FR25: «لا
// نتائج» is not «فشل الطلب»), so a failure here never becomes the generic error page.
import { headers } from "next/headers";
import { log } from "@souq/log";
import type { WantedFilters } from "@souq/domain";
import type { SessionAuth } from "../auth/guards.ts";
import { pageSession } from "../auth/page.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import { countSearch, searchLimits } from "../listings/limits.ts";
import type { PublicReadContext } from "../listings/public.ts";
import {
  myWantedRequest,
  readMyWanted,
  readWantedForOwner,
  type OwnerWanted,
  type OwnerWantedPage,
} from "./manage.ts";
import { readPublicWanted, searchWanted, type WantedDetail, type WantedPage } from "./public.ts";

export type WantedPageResult =
  | { kind: "ok"; page: WantedPage }
  | { kind: "invalid" }
  | { kind: "limited"; retryAfter: number }
  | { kind: "failed" };

async function reader(): Promise<{
  ctx: PublicReadContext;
  memberId: string | null;
  requestHeaders: Headers;
}> {
  const requestHeaders = new Headers(await headers());
  const env = serverEnv();
  const auth = await pageSession();
  return {
    ctx: {
      db: appDb(),
      traceId: traceIdOf(requestHeaders),
      appSecret: env.APP_SECRET,
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      claims: auth?.identity.claims ?? null,
    },
    memberId: auth?.identity.userId ?? null,
    requestHeaders,
  };
}

/**
 * One page of public wanted cards. `count` is RL04: /wanted counts every view; the home page does
 * not count its section again (owner item 5: one view of the home page is one search).
 */
export async function loadWantedPage(
  filters: WantedFilters,
  cursor: string | null,
  limit: number,
  { count }: { count: boolean },
): Promise<WantedPageResult> {
  const { ctx, memberId, requestHeaders } = await reader();
  try {
    if (count) {
      await countSearch(ctx.db, ctx.traceId, searchLimits(serverEnv(), requestHeaders, memberId));
    }
    return { kind: "ok", page: await searchWanted(ctx, filters, cursor, limit) };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === "RATE_LIMITED") {
        return { kind: "limited", retryAfter: error.retryAfter ?? 60 };
      }
      if (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST") {
        return { kind: "invalid" };
      }
    }
    log.error("wanted.page_read_failed", {
      trace_id: ctx.traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}

/** API043 for /wanted/{id}: the public request or null (the generic «غير متاح»). */
export async function loadPublicWanted(id: string): Promise<WantedDetail | null> {
  const { ctx } = await reader();
  return readPublicWanted(ctx, id);
}

export type MyWantedPageResult =
  { kind: "ok"; page: OwnerWantedPage } | { kind: "invalid" } | { kind: "failed" };

function ownerContext(auth: SessionAuth, traceId: string) {
  return {
    db: appDb(),
    traceId,
    appSecret: serverEnv().APP_SECRET,
    identity: () => Promise.resolve(auth.identity),
  };
}

/** API044 for /account/wanted: one page of the tab, or the page's state. */
export async function loadMyWantedPage(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<MyWantedPageResult> {
  const traceId = traceIdOf(await headers());
  try {
    return {
      kind: "ok",
      page: await readMyWanted(ownerContext(auth, traceId), myWantedRequest(params)),
    };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    log.error("wanted.owner_page_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}

/** The member's own request for the edit page, or null (another member's or unknown). */
export async function loadOwnerWanted(auth: SessionAuth, id: string): Promise<OwnerWanted | null> {
  return readWantedForOwner(ownerContext(auth, traceIdOf(await headers())), id);
}
