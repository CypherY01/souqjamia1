// Task 5.7: the server side of /account/blocks (API064), with the page's states.
import { headers } from "next/headers";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import { blocksRequest, readMyBlocks, type BlockPage } from "./blocks.ts";

export type BlocksPageResult =
  { kind: "ok"; page: BlockPage } | { kind: "invalid" } | { kind: "failed" };

/** API064 for /account/blocks: one page of the member's block list, or the page's state. */
export async function loadBlocksPage(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<BlocksPageResult> {
  const traceId = traceIdOf(await headers());
  const env = serverEnv();
  try {
    return {
      kind: "ok",
      page: await readMyBlocks(
        {
          db: appDb(),
          traceId,
          appSecret: env.APP_SECRET,
          supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
          identity: () => Promise.resolve(auth.identity),
        },
        blocksRequest(params),
      ),
    };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    log.error("blocks.page_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}
