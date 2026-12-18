// Task 5.2 (plan/task-5.2.md): messages and the read cursor. API054 (FR31, FR64, BR31, TC12,
// TC39), API055 (FR31, FR41, BR32, DEC14, DEC89, DEC90, RL07, TC13, TC40) and API056 (FR64, BR31,
// DEC13, TC39).
//  - The guard is member (x-access participant: a member, then the database's participant check;
//    a third party, an unknown or a malformed id are the same 404).
//  - API055 (DEC90): no Idempotency-Key; client_message_id is the key. The same text again returns
//    the saved message (200), another text or other images under the same id is 409
//    IDEMPOTENCY_CONFLICT. The sender, the type and the sequence come from the database; any other
//    field is 400 BAD_REQUEST.
//  - Task 5.3 (plan/task-5.3.md, FR69, DEC21, DEC91): up to three of the sender's ready chat
//    images of this conversation (media_ids, MEDIA_INVALID or MEDIA_NOT_READY on
//    media_ids.<index>); with images the text is optional. A read carries each image's private
//    w600 link, signed for 60 seconds after the transaction (DEC72, DEC91 b), or null when the
//    image is gone. The large image is API041 (lib/media/access.ts).
//  - The text of a message, its image ids, keys and links are never logged, notified, emailed or
//    audited (plan/task-5.2.md, plan/task-5.3.md).
// Framework-free, so integration tests run it as is.
import { MESSAGE_MAX_IMAGES, MESSAGES_PAGE_MAX, parseMessageInput } from "@souq/domain";
import { z } from "zod";
import { requireMember } from "../auth/guards.ts";
import type { Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { StorageUnavailableError, type MediaSigner } from "../media/storage.ts";
import { readDealsIn, type DealCard } from "../deals/deals.ts";
import { readOffersIn, type Offer } from "../offers/offers.ts";
import type { WhatsAppState } from "../whatsapp/whatsapp.ts";
import {
  readDetailWithReference,
  type ConversationDetail,
  type ConversationsContext,
} from "./conversations.ts";

/** API055's body (contracts MessageInput). */
export const MessageSendBody = z.strictObject({
  client_message_id: z.uuid(),
  body: z.string().optional(),
  media_ids: z.array(z.uuid()).max(MESSAGE_MAX_IMAGES).optional(),
});

/** API056's body (contracts ReadInput). */
export const ReadBody = z.strictObject({
  through_seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  mark_all: z.boolean().optional(),
});

export type MessageType = "text" | "image" | "offer" | "system" | "deal";

/** contracts Attachment (task 5.3): the private w600 link, or null when the image is gone. */
export interface Attachment {
  media_id: string;
  position: number;
  preview: { url: string; expires_at: string } | null;
}

/** contracts Message (an offer message carries its card: task 5.5). */
export interface Message {
  id: string;
  message_seq: number;
  sender_id: string | null;
  type: MessageType;
  body: string | null;
  attachments: Attachment[];
  /** Task 5.5: the card of an offer message, in the state of now (DEC93 a); null otherwise. */
  offer: Offer | null;
  /** Task 6.1 (DEC106 d): the card of a deal message, in the state of now; null otherwise. */
  deal: DealCard | null;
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

/** The reads of messages sign the images' links, so they take the Storage signer. */
export interface MessagesContext extends ConversationsContext {
  signer: MediaSigner;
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

interface AttachmentRow {
  message_id: string;
  attachment_position: number;
  media_id: string;
  preview_key: string | null;
}

/** A page read in the transaction, with the images' keys to sign after it. */
export interface UnsignedPage {
  page: MessagePage;
  keys: Map<Attachment, string>;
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
  readerId: string,
): Promise<UnsignedPage | null> {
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
      deal: null,
      client_message_id: row.client_message_id,
      created_at: row.created_at.toISOString(),
    }))
    .sort((a, b) => a.message_seq - b.message_seq);
  const keys = new Map<Attachment, string>();
  const imageMessages = items.filter((item) => item.type === "image");
  if (imageMessages.length > 0) {
    const attachments = await tx.query<AttachmentRow>(
      `select message_id, attachment_position, media_id, preview_key
         from app.conversation_attachments($1::uuid, $2::uuid[])`,
      [id, imageMessages.map((item) => item.id)],
    );
    const byId = new Map(imageMessages.map((item) => [item.id, item]));
    for (const row of attachments.rows) {
      const attachment: Attachment = {
        media_id: row.media_id,
        position: row.attachment_position,
        preview: null,
      };
      byId.get(row.message_id)?.attachments.push(attachment);
      if (row.preview_key !== null) keys.set(attachment, row.preview_key);
    }
  }
  // Task 5.5: the offer cards, in the same transaction.
  const offerMessages = items.filter((item) => item.type === "offer");
  if (offerMessages.length > 0) {
    const offers = await readOffersIn(
      tx,
      id,
      offerMessages.map((item) => item.id),
    );
    for (const item of offerMessages) item.offer = offers.get(item.id) ?? null;
  }
  // Task 6.1: the deal cards, in the same transaction.
  const dealMessages = items.filter((item) => item.type === "deal");
  if (dealMessages.length > 0) {
    const deals = await readDealsIn(
      tx,
      readerId,
      id,
      dealMessages.map((item) => item.id),
    );
    for (const item of dealMessages) item.deal = deals.get(item.id) ?? null;
  }
  return {
    page: {
      items,
      lastSeq: Number(conversation.last_seq),
      hasMore,
      myLastReadSeq: Number(conversation.my_last_read_seq),
    },
    keys,
  };
}

/**
 * After the transaction (DEC72): one 60-second link per image (DEC91 b). An image Storage does
 * not sign keeps preview null («الصورة غير متاحة»); Storage down is SERVICE_UNAVAILABLE.
 */
export async function signPage(unsigned: UnsignedPage, signer: MediaSigner): Promise<MessagePage> {
  if (unsigned.keys.size === 0) return unsigned.page;
  let links;
  try {
    links = await signer.signPrivateMany([...unsigned.keys.values()]);
  } catch (error) {
    if (error instanceof StorageUnavailableError) throw new ApiError("SERVICE_UNAVAILABLE");
    throw error;
  }
  for (const [attachment, key] of unsigned.keys) {
    const link = links.get(key);
    attachment.preview =
      link === undefined ? null : { url: link.url, expires_at: link.expiresAt.toISOString() };
  }
  return unsigned.page;
}

/** API054: a page of the conversation's messages, ordered by message_seq (BR31). */
export async function readMessages(
  ctx: MessagesContext,
  id: string,
  request: MessagesRequest,
): Promise<MessagePage> {
  const { identity, state } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const page = await ctx.db.withActor(identity.claims, ctx.traceId, (tx) =>
    readMessagesIn(tx, id, request, state.userId),
  );
  if (page === null) throw new ApiError("NOT_FOUND");
  return signPage(page, ctx.signer);
}

export interface ConversationWithMessages {
  conversation: ConversationDetail;
  page: MessagePage;
  /** Task 5.5: today's price or budget, for the offer dialog. */
  referenceMinor: number | null;
  /** Task 6.1: the context has a deal in another conversation (the owner's addition 1). */
  dealElsewhere: boolean;
  /** DEC105 b and c: what the reader sees of the seller's WhatsApp. */
  whatsapp: WhatsAppState;
}

/**
 * /messages/{id}: API053 and API054 in one transaction of the reader (the latest page, or the page
 * before ?before=), so the page shows one consistent state. NOT_FOUND for anyone else.
 */
export async function readConversationWithMessages(
  ctx: MessagesContext,
  id: string,
  request: MessagesRequest,
): Promise<ConversationWithMessages> {
  const { identity, state } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const result = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const detail = await readDetailWithReference(tx, id, ctx.supabaseUrl);
    if (detail === null) return null;
    const page = await readMessagesIn(tx, id, request, state.userId);
    return page === null ? null : { ...detail, page };
  });
  if (result === null) throw new ApiError("NOT_FOUND");
  return {
    conversation: result.conversation,
    referenceMinor: result.referenceMinor,
    dealElsewhere: result.dealElsewhere,
    whatsapp: result.whatsapp,
    page: await signPage(result.page, ctx.signer),
  };
}

/** API055: saves one text or image message, or returns the saved one (same client_message_id). */
export async function sendMessage(
  request: Request,
  ctx: ConversationsContext,
  id: string,
): Promise<SentMessage> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const input = await readJson(request, MessageSendBody);
  const parsed = parseMessageInput(input.body, input.media_ids);
  if (!parsed.ok) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: parsed.field, code: parsed.error }],
    });
  }

  // DEC72: the whole body may run again, with the same input; the retry finds the saved row.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ message_id: string; message_seq: string; created: boolean }>(
      `select message_id, message_seq::text as message_seq, created
         from app.send_message($1::uuid, $2::uuid, $3, $4::uuid[])`,
      [id, input.client_message_id, parsed.body, [...parsed.mediaIds]],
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
