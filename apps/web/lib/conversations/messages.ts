// Task 5.2 (plan/task-5.2.md): messages and the read cursor. API054 (FR31, FR64, BR31, TC12,
// TC39), API055 (FR31, FR41, BR32, DEC14, DEC89, DEC90, RL07, TC13, TC40) and API056 (FR64, BR31,
// DEC13, TC39).
//  - The guard is member (x-access participant: a member, then the database's participant check;
//    a third party, an unknown or a malformed id are the same 404).
//  - API055 (DEC90): no Idempotency-Key; client_message_id is the key. The same text again returns
//    the saved message (200), another text under the same id is 409 IDEMPOTENCY_CONFLICT. Images
//    come with task 5.3: a non-empty media_ids is VALIDATION_FAILED now. The sender, the type and
//    the sequence come from the database; any other field is 400 BAD_REQUEST.
//  - The text of a message is never logged, notified, emailed or audited (plan/task-5.2.md).
// Framework-free, so integration tests run it as is.
import { MESSAGES_PAGE_MAX, parseMessageBody } from "@souq/domain";
import { z } from "zod";
import { requireMember } from "../auth/guards.ts";
import type { Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { readDetail, type ConversationDetail, type ConversationsContext } from "./conversations.ts";

/** API055's body (contracts MessageInput). */
export const MessageSendBody = z.strictObject({
  client_message_id: z.uuid(),
  body: z.string().optional(),
  media_ids: z.array(z.uuid()).max(3).optional(),
});

/** API056's body (contracts ReadInput). */
export const ReadBody = z.strictObject({
  through_seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  mark_all: z.boolean().optional(),
});

export type MessageType = "text" | "image" | "offer" | "meetup" | "system";

/** contracts Message (task 5.2: text only; attachments, offer and meetup come with 5.3 to 5.6). */
export interface Message {
  id: string;
  message_seq: number;
  sender_id: string | null;
  type: MessageType;
  body: string | null;
  attachments: never[];
  offer: null;
  meetup: null;
  /** The reader's own messages only. */
  client_message_id: string | null;
  created_at: string;
}

export interface MessagePage {
  items: Message[];
  /** The conversation's committed last sequence (FR40: the gap recovery reads after it). */
  lastSeq: number;
  /** Older messages exist (before_seq or the latest page), or newer ones (after_seq). */
  hasMore: boolean;
  /** The reader's read cursor at the time of the read (the «رسائل جديدة» separator). */
  myLastReadSeq: number;
}

export interface MessagesRequest {
  afterSeq: number | null;
  beforeSeq: number | null;
  limit: number;
}

/** contracts MessageSaved. */
export interface MessageSaved {
  id: string;
  message_seq: number;
  status: "saved";
}

export interface SentMessage {
  message: MessageSaved;
  /** false for a retry of a saved message: the route answers 200 instead of 201. */
  created: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function seqParam(params: URLSearchParams, name: "after_seq" | "before_seq"): number | null {
  const value = params.get(name);
  if (value === null || value === "") return null;
  if (!/^[0-9]{1,15}$/.test(value)) {
    throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: name, code: "invalid_type" }] });
  }
  return Number(value);
}

/** API054's query: after_seq or before_seq, never both, and the limit (default 20, at most 50). */
export function messagesRequest(params: URLSearchParams, defaultLimit?: number): MessagesRequest {
  const afterSeq = seqParam(params, "after_seq");
  const beforeSeq = seqParam(params, "before_seq");
  if (afterSeq !== null && beforeSeq !== null) {
    throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: "before_seq", code: "one_of" }] });
  }
  const limit =
    params.get("limit") === null && defaultLimit !== undefined
      ? Math.min(defaultLimit, MESSAGES_PAGE_MAX)
      : parseLimit(params.get("limit"));
  return { afterSeq, beforeSeq, limit };
}

interface MessageRow {
  message_id: string;
  message_seq: string;
  sender_id: string | null;
  type: MessageType;
  body: string | null;
  client_message_id: string | null;
  created_at: Date;
}

/** API054 inside a transaction of the reader: null when they are not a party (404). */
export async function readMessagesIn(
  tx: Tx,
  id: string,
  request: MessagesRequest,
): Promise<MessagePage | null> {
  const head = await tx.query<{ last_seq: string; my_last_read_seq: string }>(
    `select last_seq::text as last_seq, my_last_read_seq::text as my_last_read_seq
       from app.conversation_detail($1)`,
    [id],
  );
  const conversation = head.rows[0];
  if (conversation === undefined) return null;
  const result = await tx.query<MessageRow>(
    `select message_id, message_seq::text as message_seq, sender_id, type, body,
            client_message_id, created_at
       from app.conversation_messages($1, $2::bigint, $3::bigint, $4)`,
    [id, request.afterSeq, request.beforeSeq, request.limit + 1],
  );
  const hasMore = result.rows.length > request.limit;
  const rows = result.rows.slice(0, request.limit);
  const items = rows
    .map((row): Message => ({
      id: row.message_id,
      message_seq: Number(row.message_seq),
      sender_id: row.sender_id,
      type: row.type,
      body: row.body,
      attachments: [],
      offer: null,
      meetup: null,
      client_message_id: row.client_message_id,
      created_at: row.created_at.toISOString(),
    }))
    .sort((a, b) => a.message_seq - b.message_seq);
  return {
    items,
    lastSeq: Number(conversation.last_seq),
    hasMore,
    myLastReadSeq: Number(conversation.my_last_read_seq),
  };
}

/** API054: a page of the conversation's messages, ordered by message_seq (BR31). */
export async function readMessages(
  ctx: ConversationsContext,
  id: string,
  request: MessagesRequest,
): Promise<MessagePage> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const page = await ctx.db.withActor(identity.claims, ctx.traceId, (tx) =>
    readMessagesIn(tx, id, request),
  );
  if (page === null) throw new ApiError("NOT_FOUND");
  return page;
}

export interface ConversationWithMessages {
  conversation: ConversationDetail;
  page: MessagePage;
}

/**
 * /messages/{id}: API053 and API054 in one transaction of the reader (the latest page, or the page
 * before ?before=), so the page shows one consistent state. NOT_FOUND for anyone else.
 */
export async function readConversationWithMessages(
  ctx: ConversationsContext,
  id: string,
  request: MessagesRequest,
): Promise<ConversationWithMessages> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const result = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const conversation = await readDetail(tx, id, ctx.supabaseUrl);
    if (conversation === null) return null;
    const page = await readMessagesIn(tx, id, request);
    return page === null ? null : { conversation, page };
  });
  if (result === null) throw new ApiError("NOT_FOUND");
  return result;
}

/** API055: saves one text message, or returns the saved one for the same client_message_id. */
export async function sendMessage(
  request: Request,
  ctx: ConversationsContext,
  id: string,
): Promise<SentMessage> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const input = await readJson(request, MessageSendBody);
  // DEC90: images come with task 5.3.
  if (input.media_ids !== undefined && input.media_ids.length > 0) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "media_ids", code: "not_available" }],
    });
  }
  if (input.body === undefined) {
    throw new ApiError("VALIDATION_FAILED", { fieldErrors: [{ field: "body", code: "required" }] });
  }
  const body = parseMessageBody(input.body);
  if (!body.ok) {
    throw new ApiError("VALIDATION_FAILED", { fieldErrors: [{ field: "body", code: body.error }] });
  }

  // DEC72: the whole body may run again, with the same input; the retry finds the saved row.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ message_id: string; message_seq: string; created: boolean }>(
      `select message_id, message_seq::text as message_seq, created
         from app.send_message($1::uuid, $2::uuid, $3)`,
      [id, input.client_message_id, body.value],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.send_message returned no row");
    return {
      message: { id: row.message_id, message_seq: Number(row.message_seq), status: "saved" },
      created: row.created,
    };
  });
}

/** API056: the reader's cursor, the greater of the old one and through_seq (or last_seq). */
export async function markRead(
  request: Request,
  ctx: ConversationsContext,
  id: string,
): Promise<{ last_read_seq: number }> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const input = await readJson(request, ReadBody);
  const markAll = input.mark_all === true;
  if (markAll && input.through_seq !== undefined) {
    throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: "through_seq", code: "one_of" }] });
  }
  if (!markAll && input.through_seq === undefined) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "through_seq", code: "required" }],
    });
  }
  const cursor = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ last_read_seq: string }>(
      "select app.mark_conversation_read($1::uuid, $2::bigint, $3)::text as last_read_seq",
      [id, markAll ? null : (input.through_seq ?? null), markAll],
    );
    return result.rows[0]?.last_read_seq;
  });
  if (cursor === undefined) throw new Error("app.mark_conversation_read returned no row");
  return { last_read_seq: Number(cursor) };
}
