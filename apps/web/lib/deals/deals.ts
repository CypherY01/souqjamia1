// Task 6.1 (plan/task-6.1.md, DEC106): deals. API066 (FR66, BR30, BR35, DEC33, DEC40, TC36, TC78),
// API067 and API068 (FR66), API069 (DEC16, DEC33, TC36) and API070 (DEC33, DEC56).
//  - The guard is member (x-access participant: a member, then the database's participant check;
//    a third party, an unknown or a malformed id are the same 404).
//  - API066 takes conversation_id only and an Idempotency-Key (201 new, 200 replay). The seller,
//    the buyer, the listing or request, the times and the reasons come from the database, never
//    the body (DEC33, DEC56): API069 and API070 take expected_version only, and any other field
//    is 400 (readJson's strict object).
//  - The site takes no payment (FR36, BR12): a deal records an exchange made between the parties.
//  - No name, amount or member text goes to a log, a notification, an email or an event.
// Framework-free, so integration tests run it as is.
import {
  DEAL_LIST_FILTERS,
  dealCapabilities,
  type ConversationRole,
  type DealCapabilities,
  type DealListFilter,
} from "@souq/domain";
import type { enums } from "@souq/domain";
import { z } from "zod";
import { requireMember } from "../auth/guards.ts";
import type {
  ConversationContext,
  ConversationsContext,
  InboxContext,
  PartySummary,
} from "../conversations/conversations.ts";
import type { Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { idempotencyKey } from "../http/idempotency.ts";
import { publicImageSet } from "../media/public.ts";
import {
  NO_REVIEWS,
  readDealReviews,
  type DealReviews,
  type MyReview,
  type ReceivedReview,
} from "../reviews/reviews.ts";

/** API066's body (contracts DealCreateInput). */
export const DealCreateBody = z.strictObject({ conversation_id: z.uuid() });

/** API069's and API070's body (contracts VersionInput). DEC56: no reason. */
export const DealVersionBody = z.strictObject({
  expected_version: z.number().int().min(1).max(2_147_483_647),
});

/** contracts DealCard: the card in the conversation. */
export interface DealCard {
  id: string;
  conversation_id: string;
  seller_id: string;
  buyer_id: string;
  status: enums.DealStatus;
  seller_confirmed_at: string | null;
  buyer_confirmed_at: string | null;
  completed_at: string | null;
  expires_at: string;
  cancelled_at: string | null;
  cancel_reason: enums.DealCancelReason | null;
  created_at: string;
  version: number;
  capabilities: DealCapabilities;
  /** Task 6.2 (DEC108 a): the reader reviewed this deal. */
  reviewed_by_me: boolean;
  /** Task 6.2 (DEC108 a): the other party's review arrived (its content shows later). */
  review_received: boolean;
}

/** contracts Deal. Task 6.2 (DEC108 a): the reader's review and the received one. */
export interface Deal extends DealCard {
  context: ConversationContext;
  role: ConversationRole;
  other_party: PartySummary;
  /** Task 6.2: false while the other party's profile is hidden (DEC89): no link or picture. */
  other_party_available: boolean;
  /** DEC119 d: false once the conversation's messages are deleted (365 days): no link to it. */
  conversation_available: boolean;
  my_review: MyReview | null;
  received_review: ReceivedReview | null;
}

export interface DealPage {
  items: Deal[];
  nextCursor: string | null;
}

export interface MyDealsRequest {
  /** DEC107 b: expired is cancelled with timeout; cancelled, any other reason. */
  status: DealListFilter | null;
  cursor: string | null;
  limit: number;
}

export interface CreatedDeal {
  deal: Deal;
  /** false for a retry with the same Idempotency-Key: the route answers 200 instead of 201. */
  created: boolean;
}

interface CardRow {
  deal_id: string;
  conversation_id: string;
  message_id: string;
  seller_id: string;
  buyer_id: string;
  status: enums.DealStatus;
  cancel_reason: enums.DealCancelReason | null;
  seller_confirmed_at: Date | null;
  buyer_confirmed_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  expires_at: Date;
  created_at: Date;
  version: number;
  other_visible: boolean;
}

interface DealRow extends CardRow {
  created_key: string;
  role: ConversationRole;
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
  other_college_id: string | null;
  other_college_key: string | null;
  other_college_label_ar: string | null;
  other_college_label_en: string | null;
  other_joined_month: string;
  other_avatar_media_id: string | null;
  conversation_available: boolean;
}

const CARD_COLUMNS = `deal_id, conversation_id, message_id, seller_id, buyer_id, status,
  cancel_reason, seller_confirmed_at, buyer_confirmed_at, completed_at, cancelled_at, expires_at,
  created_at, version, other_visible`;

const DEAL_COLUMNS = `${CARD_COLUMNS}, created_key, role, context_type, context_id, title,
  price_minor, is_negotiable, budget_minor, thumbnail_media_id, thumbnail_ready, context_status,
  context_available, other_id, other_display_name, other_college_id, other_college_key,
  other_college_label_ar, other_college_label_en,
  pg_catalog.to_char(other_joined_at at time zone 'Asia/Riyadh', 'YYYY-MM') as other_joined_month,
  other_avatar_media_id, conversation_available`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function cardOf(row: CardRow, readerId: string, reviews: DealReviews): DealCard {
  return {
    id: row.deal_id,
    conversation_id: row.conversation_id,
    seller_id: row.seller_id,
    buyer_id: row.buyer_id,
    status: row.status,
    seller_confirmed_at: iso(row.seller_confirmed_at),
    buyer_confirmed_at: iso(row.buyer_confirmed_at),
    completed_at: iso(row.completed_at),
    expires_at: row.expires_at.toISOString(),
    cancelled_at: iso(row.cancelled_at),
    cancel_reason: row.cancel_reason,
    created_at: row.created_at.toISOString(),
    version: row.version,
    capabilities: dealCapabilities({
      status: row.status,
      readerIsBuyer: row.buyer_id === readerId,
      otherAvailable: row.other_visible,
      completedAt: row.completed_at,
      reviewed: reviews.mine !== null,
    }),
    reviewed_by_me: reviews.mine !== null,
    review_received: reviews.received !== null,
  };
}

function dealOf(row: DealRow, readerId: string, supabaseUrl: string, reviews: DealReviews): Deal {
  return {
    ...cardOf(row, readerId, reviews),
    role: row.role,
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
    },
    other_party_available: row.other_visible,
    conversation_available: row.conversation_available,
    my_review: reviews.mine,
    received_review: reviews.received,
  };
}

/** The deal cards of the given messages of a conversation, read in the reader's transaction. */
export async function readDealsIn(
  tx: Tx,
  readerId: string,
  conversationId: string,
  messageIds: readonly string[],
): Promise<Map<string, DealCard>> {
  if (messageIds.length === 0) return new Map();
  const result = await tx.query<CardRow>(
    `select ${CARD_COLUMNS} from app.conversation_deals($1::uuid, $2::uuid[])`,
    [conversationId, [...messageIds]],
  );
  const reviews = await readDealReviews(
    tx,
    result.rows.map((row) => row.deal_id),
  );
  return new Map(
    result.rows.map((row) => [
      row.message_id,
      cardOf(row, readerId, reviews.get(row.deal_id) ?? NO_REVIEWS),
    ]),
  );
}

async function readDealRow(
  tx: Tx,
  readerId: string,
  id: string,
  supabaseUrl: string,
): Promise<Deal | null> {
  const result = await tx.query<DealRow>(`select ${DEAL_COLUMNS} from app.deal_detail($1::uuid)`, [
    id,
  ]);
  const row = result.rows[0];
  if (row === undefined) return null;
  const reviews = (await readDealReviews(tx, [id])).get(id) ?? NO_REVIEWS;
  return dealOf(row, readerId, supabaseUrl, reviews);
}

/** API066: the seller records the deal of a conversation, or the saved one (same key). */
export async function createDeal(
  request: Request,
  ctx: ConversationsContext,
): Promise<CreatedDeal> {
  const { identity, state } = await requireMember(ctx, { db: ctx.db });
  const key = idempotencyKey(request);
  const input = await readJson(request, DealCreateBody);

  // DEC72: the whole body may run again, with the same input and key; the retry finds the deal.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ deal_id: string; created: boolean }>(
      "select deal_id, created from app.create_deal($1::uuid, $2::uuid)",
      [input.conversation_id, key],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.create_deal returned no row");
    const deal = await readDealRow(tx, state.userId, row.deal_id, ctx.supabaseUrl);
    if (deal === null) throw new Error("the created deal is not readable");
    return { deal, created: row.created };
  });
}

/** API068: one deal of the session member (a third party: 404). */
export async function readDeal(ctx: ConversationsContext, id: string): Promise<Deal> {
  const { identity, state } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const deal = await ctx.db.withActor(identity.claims, ctx.traceId, (tx) =>
    readDealRow(tx, state.userId, id, ctx.supabaseUrl),
  );
  if (deal === null) throw new ApiError("NOT_FOUND");
  return deal;
}

/** API069 (the buyer confirms) and API070 (either party cancels). */
export async function changeDeal(
  request: Request,
  ctx: ConversationsContext,
  id: string,
  action: "confirm" | "cancel",
): Promise<Deal> {
  const { identity, state } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const input = await readJson(request, DealVersionBody);
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query(
      action === "confirm"
        ? "select app.confirm_deal($1::uuid, $2::integer)"
        : "select app.cancel_deal($1::uuid, $2::integer)",
      [id, input.expected_version],
    );
    const deal = await readDealRow(tx, state.userId, id, ctx.supabaseUrl);
    if (deal === null) throw new Error("the changed deal is not readable");
    return deal;
  });
}

/** API067's query: status, the cursor and the limit. */
export function myDealsRequest(params: URLSearchParams): MyDealsRequest {
  const rawStatus = params.get("status");
  let status: DealListFilter | null = null;
  if (rawStatus !== null && rawStatus !== "") {
    const found = DEAL_LIST_FILTERS.find((value) => value === rawStatus);
    if (found === undefined) {
      throw new ApiError("BAD_REQUEST", {
        fieldErrors: [{ field: "status", code: "invalid_value" }],
      });
    }
    status = found;
  }
  const cursor = params.get("cursor");
  return {
    status,
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

function cursorFilters(request: MyDealsRequest): Record<string, unknown> {
  return { list: "deals", status: request.status };
}

function afterOf(appSecret: string, request: MyDealsRequest): [string, string] | [null, null] {
  if (request.cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, request.cursor, cursorFilters(request));
  const [key, id] = keys;
  if (keys.length !== 2 || typeof key !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [key, id];
}

/** API067: the member's deals (as seller and buyer), newest first, in the state of now. */
export async function readMyDeals(ctx: InboxContext, request: MyDealsRequest): Promise<DealPage> {
  const { identity, state } = await requireMember(ctx, { db: ctx.db });
  const after = afterOf(ctx.appSecret, request);
  const rows = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<DealRow>(
      `select ${DEAL_COLUMNS} from app.my_deals($1, $2, $3::uuid, $4)`,
      [request.status, after[0], after[1], request.limit + 1],
    );
    return {
      rows: result.rows,
      reviews: await readDealReviews(
        tx,
        result.rows.map((row) => row.deal_id),
      ),
    };
  });
  const page = rows.rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map((row) =>
      dealOf(row, state.userId, ctx.supabaseUrl, rows.reviews.get(row.deal_id) ?? NO_REVIEWS),
    ),
    nextCursor:
      rows.rows.length > request.limit && last !== undefined
        ? encodeCursor(ctx.appSecret, [last.created_key, last.deal_id], cursorFilters(request))
        : null,
  };
}
