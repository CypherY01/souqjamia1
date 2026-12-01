// Task 5.5 (plan/task-5.5.md, DEC93): price offers. API057 (FR33, FR34, FR42, BR09, BR33, RL08,
// TC14, TC43, TC73), API058 (FR35, FR36, FR65, BR12, BR13, TC15, TC44, TC45) and API113 (FR34,
// FR35).
//  - The guard is member (x-access participant for API057 and API058: a member, then the
//    database's participant check; a third party, an unknown or a malformed id are the same 404).
//  - API057 (DEC93 d): no Idempotency-Key; client_message_id is the key. The same amount again
//    returns the saved offer (200), another amount 409 IDEMPOTENCY_CONFLICT. The buyer, the
//    seller, the reference and the expiry come from the database, never the body (BR09).
//  - API058 keeps the Idempotency-Key (UC12): a true retry returns the offer as it is now.
//  - The site takes no payment (DEC93 g): an accepted offer reserves nothing (FR36, BR12).
//  - The amount never goes to a log, a notification, an email or an event (BR38).
// Framework-free, so integration tests run it as is.
import { offerAmountError, type OfferAction } from "@souq/domain";
import type { enums } from "@souq/domain";
import { z } from "zod";
import { requireMember } from "../auth/guards.ts";
import type { Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { idempotencyKey } from "../http/idempotency.ts";
import { publicImageSet } from "../media/public.ts";
import type {
  ConversationContext,
  ConversationsContext,
  InboxContext,
  PartySummary,
} from "../conversations/conversations.ts";

/** API057's body (contracts OfferInput). The range is checked below with its field code. */
export const OfferSendBody = z.strictObject({
  amount_minor: z.number().int(),
  client_message_id: z.uuid(),
});

/** API058's body (contracts OfferAction). */
export const OfferActionBody = z.strictObject({
  action: z.enum(["accept", "reject", "withdraw"]),
  expected_version: z.number().int().min(1).max(2_147_483_647),
});

/** contracts Offer. */
export interface Offer {
  id: string;
  conversation_id: string;
  message_id: string;
  buyer_id: string;
  seller_id: string;
  amount_minor: number;
  reference_minor: number;
  reference_kind: enums.OfferReferenceKind;
  status: enums.OfferStatus;
  cancel_reason: enums.OfferCancelReason | null;
  expires_at: string;
  responded_at: string | null;
  created_at: string;
  version: number;
}

/** contracts OfferListItem. */
export interface OfferListItem extends Offer {
  context: ConversationContext;
  other_party: PartySummary;
}

export interface OfferPage {
  items: OfferListItem[];
  nextCursor: string | null;
}

export type OfferRole = "sent" | "received";

export interface MyOffersRequest {
  role: OfferRole;
  status: enums.OfferStatus | null;
  cursor: string | null;
  limit: number;
}

export interface SentOffer {
  offer: Offer;
  /** false for a retry of a saved offer: the route answers 200 instead of 201. */
  created: boolean;
}

interface OfferRow {
  offer_id: string;
  conversation_id: string;
  message_id: string;
  buyer_id: string;
  seller_id: string;
  amount_minor: number;
  reference_minor: number;
  reference_kind: enums.OfferReferenceKind;
  status: enums.OfferStatus;
  cancel_reason: enums.OfferCancelReason | null;
  expires_at: Date;
  responded_at: Date | null;
  created_at: Date;
  version: number;
}

interface OfferListRow extends OfferRow {
  created_key: string;
  context_type: "listing" | "wanted";
  context_id: string;
  title: string;
  price_minor: number | null;
  is_negotiable: boolean | null;
  budget_minor: number | null;
  thumbnail_media_id: string | null;
  thumbnail_ready: boolean;
  context_status: string;
  context_available: boolean;
  other_id: string;
  other_display_name: string;
  other_visible: boolean;
  other_college_id: string | null;
  other_college_key: string | null;
  other_college_label_ar: string | null;
  other_college_label_en: string | null;
  other_joined_month: string;
  other_avatar_media_id: string | null;
}

const OFFER_COLUMNS = `offer_id, conversation_id, message_id, buyer_id, seller_id, amount_minor,
  reference_minor, reference_kind, status, cancel_reason, expires_at, responded_at, created_at,
  version`;

const LIST_COLUMNS = `${OFFER_COLUMNS}, created_key, context_type, context_id, title, price_minor,
  is_negotiable, budget_minor, thumbnail_media_id, thumbnail_ready, context_status,
  context_available, other_id, other_display_name, other_visible, other_college_id,
  other_college_key, other_college_label_ar, other_college_label_en,
  pg_catalog.to_char(other_joined_at at time zone 'Asia/Riyadh', 'YYYY-MM') as other_joined_month,
  other_avatar_media_id`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUSES: readonly enums.OfferStatus[] = [
  "pending",
  "accepted",
  "rejected",
  "withdrawn",
  "expired",
  "cancelled",
];

function offerOf(row: OfferRow): Offer {
  return {
    id: row.offer_id,
    conversation_id: row.conversation_id,
    message_id: row.message_id,
    buyer_id: row.buyer_id,
    seller_id: row.seller_id,
    amount_minor: row.amount_minor,
    reference_minor: row.reference_minor,
    reference_kind: row.reference_kind,
    status: row.status,
    cancel_reason: row.cancel_reason,
    expires_at: row.expires_at.toISOString(),
    responded_at: row.responded_at === null ? null : row.responded_at.toISOString(),
    created_at: row.created_at.toISOString(),
    version: row.version,
  };
}

/** The offer cards of the given messages of a conversation, read in the reader's transaction. */
export async function readOffersIn(
  tx: Tx,
  conversationId: string,
  messageIds: readonly string[],
): Promise<Map<string, Offer>> {
  if (messageIds.length === 0) return new Map();
  const result = await tx.query<OfferRow>(
    `select ${OFFER_COLUMNS} from app.conversation_offers($1::uuid, $2::uuid[])`,
    [conversationId, [...messageIds]],
  );
  return new Map(result.rows.map((row) => [row.message_id, offerOf(row)]));
}

async function readOffer(tx: Tx, id: string): Promise<Offer | null> {
  const result = await tx.query<OfferRow>(
    `select ${OFFER_COLUMNS} from app.offer_detail($1::uuid)`,
    [id],
  );
  const row = result.rows[0];
  return row === undefined ? null : offerOf(row);
}

/** API057: the buyer's offer card, or the saved one (same client_message_id). */
export async function sendOffer(
  request: Request,
  ctx: ConversationsContext,
  conversationId: string,
): Promise<SentOffer> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(conversationId)) throw new ApiError("NOT_FOUND");
  const input = await readJson(request, OfferSendBody);
  const problem = offerAmountError(input.amount_minor);
  if (problem !== null) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "amount_minor", code: problem }],
    });
  }

  // DEC72: the whole body may run again, with the same input; the retry finds the saved offer.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ offer_id: string; created: boolean }>(
      "select offer_id, created from app.send_offer($1::uuid, $2::uuid, $3::integer)",
      [conversationId, input.client_message_id, input.amount_minor],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.send_offer returned no row");
    const offer = await readOffer(tx, row.offer_id);
    if (offer === null) throw new Error("the sent offer is not readable");
    return { offer, created: row.created };
  });
}

/** API058: accept or reject (the seller), withdraw (the buyer), once (BR13). */
export async function decideOffer(
  request: Request,
  ctx: ConversationsContext,
  offerId: string,
): Promise<Offer> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(offerId)) throw new ApiError("NOT_FOUND");
  const key = idempotencyKey(request);
  const input = await readJson(request, OfferActionBody);
  const action: OfferAction = input.action;

  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.decide_offer($1::uuid, $2, $3::integer, $4::uuid)", [
      offerId,
      action,
      input.expected_version,
      key,
    ]);
    const offer = await readOffer(tx, offerId);
    if (offer === null) throw new Error("the decided offer is not readable");
    return offer;
  });
}

/** API113's query: role (required), status, the cursor and the limit. */
export function myOffersRequest(params: URLSearchParams): MyOffersRequest {
  const role = params.get("role");
  if (role !== "sent" && role !== "received") {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "role", code: role === null ? "required" : "invalid_value" }],
    });
  }
  const rawStatus = params.get("status");
  let status: enums.OfferStatus | null = null;
  if (rawStatus !== null && rawStatus !== "") {
    const found = STATUSES.find((value) => value === rawStatus);
    if (found === undefined) {
      throw new ApiError("BAD_REQUEST", {
        fieldErrors: [{ field: "status", code: "invalid_value" }],
      });
    }
    status = found;
  }
  const cursor = params.get("cursor");
  return {
    role,
    status,
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

function cursorFilters(request: MyOffersRequest): Record<string, unknown> {
  return { list: "offers", role: request.role, status: request.status };
}

function afterOf(appSecret: string, request: MyOffersRequest): [string, string] | [null, null] {
  if (request.cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, request.cursor, cursorFilters(request));
  const [key, id] = keys;
  if (keys.length !== 2 || typeof key !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [key, id];
}

function listItemOf(row: OfferListRow, supabaseUrl: string): OfferListItem {
  return {
    ...offerOf(row),
    context: {
      type: row.context_type,
      id: row.context_id,
      title: row.title,
      status: row.context_status,
      price_minor: row.price_minor,
      is_negotiable: row.is_negotiable,
      budget_minor: row.budget_minor,
      thumbnail:
        row.thumbnail_ready && row.thumbnail_media_id !== null
          ? publicImageSet(supabaseUrl, row.thumbnail_media_id)
          : null,
      available: row.context_available,
    },
    other_party: {
      id: row.other_id,
      display_name: row.other_display_name,
      avatar:
        row.other_avatar_media_id === null
          ? null
          : publicImageSet(supabaseUrl, row.other_avatar_media_id),
      college:
        row.other_college_id === null || row.other_college_key === null
          ? null
          : {
              id: row.other_college_id,
              key: row.other_college_key,
              label_ar: row.other_college_label_ar ?? "",
              label_en: row.other_college_label_en,
            },
      joined_month: row.other_joined_month,
      // Task 7.6 brings the student badge.
      student_badge: false,
    },
  };
}

/** API113: the member's sent or received offers, newest first, in the state of now. */
export async function readMyOffers(
  ctx: InboxContext,
  request: MyOffersRequest,
): Promise<OfferPage> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const after = afterOf(ctx.appSecret, request);
  const rows = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<OfferListRow>(
      `select ${LIST_COLUMNS} from app.my_offers($1, $2, $3, $4::uuid, $5)`,
      [request.role, request.status, after[0], after[1], request.limit + 1],
    );
    return result.rows;
  });
  const page = rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map((row) => listItemOf(row, ctx.supabaseUrl)),
    nextCursor:
      rows.length > request.limit && last !== undefined
        ? encodeCursor(ctx.appSecret, [last.created_key, last.offer_id], cursorFilters(request))
        : null,
  };
}
