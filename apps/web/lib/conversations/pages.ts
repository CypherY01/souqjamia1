// Task 5.1: the reads of /messages and /messages/{id} for the server pages, with the page's
// member session (task 5.2: the conversation's messages, and the inbox's first page beside it on
// wide screens; a failed side list only hides it).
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
import { mediaSigner } from "../media/storage.ts";
import { MESSAGES_PAGE_MAX } from "@souq/domain";
import {
  inboxRequest,
  readMyConversations,
  type ConversationDetail,
  type ConversationPage,
} from "./conversations.ts";
import { messagesRequest, readConversationWithMessages, type MessagePage } from "./messages.ts";
import type { WhatsAppState } from "../whatsapp/whatsapp.ts";

export type InboxPageResult =
  | { kind: "ok"; page: ConversationPage; q: string | null; otherId: string | null }
  | { kind: "invalid" }
  | { kind: "failed" };

export type ConversationPageResult =
  | {
      kind: "ok";
      conversation: ConversationDetail;
      messages: MessagePage;
      /** The inbox's first page, or null when it could not be read. */
      inbox: ConversationPage | null;
      /** Task 5.5: today's price or budget, for the offer dialog. */
      referenceMinor: number | null;
      /** DEC104: the reader has another listed conversation with the same member. */
      otherConversations: boolean;
      /** Task 6.1 (the owner's addition 1): the context has a deal in another conversation. */
      dealElsewhere: boolean;
      /** DEC105 b and c: the WhatsApp button, its waiting line, the seller's line, or nothing. */
      whatsapp: WhatsAppState;
    }
  | { kind: "notFound" }
  | { kind: "failed" };

function memberContext(auth: SessionAuth, traceId: string) {
  const env = serverEnv();
  return {
    db: appDb(),
    traceId,
    appSecret: env.APP_SECRET,
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    signer: mediaSigner(env),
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
      otherId: request.otherId,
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

/**
 * API053 and API054 for /messages/{id}: the conversation and its latest messages (or those before
 * ?before=), with the inbox beside it; «غير متاحة», or a failure. A malformed ?before= reads the
 * latest page.
 */
export async function loadConversationPage(
  auth: SessionAuth,
  id: string,
  before: string | null = null,
): Promise<ConversationPageResult> {
  const traceId = traceIdOf(await headers());
  const ctx = memberContext(auth, traceId);
  try {
    const params = new URLSearchParams();
    if (before !== null && /^[0-9]{1,15}$/.test(before)) params.set("before_seq", before);
    const request = messagesRequest(params, MESSAGES_PAGE_MAX);
    const { conversation, page, referenceMinor, dealElsewhere, whatsapp } =
      await readConversationWithMessages(ctx, id, request);
    let inbox: ConversationPage | null = null;
    let otherConversations = false;
    try {
      inbox = await readMyConversations(ctx, inboxRequest(new URLSearchParams()));
      // DEC104: «محادثاتك الأخرى معه» when another conversation with this member is listed.
      const withOther = await readMyConversations(
        ctx,
        inboxRequest(new URLSearchParams({ other_id: conversation.other_party.id, limit: "2" })),
      );
      otherConversations = withOther.items.some((item) => item.id !== conversation.id);
    } catch (error) {
      log.error("conversations.inbox_read_failed", {
        trace_id: traceId,
        error: error instanceof ApiError ? error.code : "unexpected",
      });
    }
    return {
      kind: "ok",
      conversation,
      messages: page,
      inbox,
      referenceMinor,
      otherConversations,
      dealElsewhere,
      whatsapp,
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
