// Task 5.1: the reads of /messages and /messages/{id} for the server pages, with the page's
// member session. Each outcome is a state of the page: a stale or forged link (back to the start),
// the generic «غير متاحة» for a conversation the reader is not a party of, or a failure with a
// retry; never the generic error page. Nothing of the conversation is logged (NFR13): the code of
// the failure and the trace id only.
import { headers } from "next/headers";
import { log } from "@souq/log";
import type { SessionAuth } from "../auth/guards.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { traceIdOf } from "../http/trace.ts";
import {
  inboxRequest,
  readConversation,
  readMyConversations,
  type ConversationDetail,
  type ConversationPage,
} from "./conversations.ts";

export type InboxPageResult =
  | { kind: "ok"; page: ConversationPage; q: string | null }
  | { kind: "invalid" }
  | { kind: "failed" };

export type ConversationPageResult =
  { kind: "ok"; conversation: ConversationDetail } | { kind: "notFound" } | { kind: "failed" };

function memberContext(auth: SessionAuth, traceId: string) {
  const env = serverEnv();
  return {
    db: appDb(),
    traceId,
    appSecret: env.APP_SECRET,
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    identity: () => Promise.resolve(auth.identity),
  };
}

/** API052 for /messages: one page of the inbox and its counts, or the page's state. */
export async function loadInboxPage(
  auth: SessionAuth,
  params: URLSearchParams,
): Promise<InboxPageResult> {
  const traceId = traceIdOf(await headers());
  try {
    const request = inboxRequest(params);
    return {
      kind: "ok",
      page: await readMyConversations(memberContext(auth, traceId), request),
      q: request.q,
    };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    log.error("conversations.inbox_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}

/** API053 for /messages/{id}: the conversation, «غير متاحة», or a failure. */
export async function loadConversationPage(
  auth: SessionAuth,
  id: string,
): Promise<ConversationPageResult> {
  const traceId = traceIdOf(await headers());
  try {
    return {
      kind: "ok",
      conversation: await readConversation(memberContext(auth, traceId), id),
    };
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") return { kind: "notFound" };
    log.error("conversations.read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}
