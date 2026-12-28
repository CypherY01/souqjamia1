// Task 5.1 (plan/task-5.1.md): conversations. API051 (FR29, FR62, BR29, DEC10, DEC89, RL06),
// API052 (FR30, DEC89) and API053 (FR28, FR32, DEC11, TC12).
//  - The guard is member (session, email, account state, current terms), as x-access says;
//    API053's participant check is the database's (a third party reads no row: 404).
//  - API051's body is one context exactly (BR29): any other field (buyer_id, seller_id, a role) is
//    400 BAD_REQUEST and changes nothing. The roles come from the database. No Idempotency-Key
//    (owner item h): the unique constraint returns the same conversation to every retry.
//  - The answer of API051 is API053's ConversationDetail, read in the same transaction.
//  - API052: a signed cursor (last_activity_at to the microsecond, id) bound to q and other_id;
//    meta has the conversation count and, separately, the incoming unread total (FR30). DEC104
//    (task m2): other_id keeps the conversations with that one member (none: an empty page).
//  - The other party (DEC89): when their profile is hidden, the name stays, without avatar or
//    college, and the UI shows no profile link (other_party_available false).
// Framework-free, so integration tests run it as is.
import {
  conversationCapabilities,
  parseInboxQuery,
  type ContextType,
  type ConversationCapabilities,
  type ConversationRole,
} from "@souq/domain";
import { z } from "zod";
import { requireMember, type GuardContext } from "../auth/guards.ts";
import type { CatalogRef } from "../catalog.ts";
import type { AppDb, Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { publicImageSet, type ImageSet } from "../media/public.ts";
import { whatsAppStateIn, type WhatsAppState } from "../whatsapp/whatsapp.ts";

/** API051's body: one context exactly (contracts ConversationCreateInput). */
export const ConversationStartBody = z.strictObject({
  listing_id: z.uuid().optional(),
  wanted_id: z.uuid().optional(),
});

/** contracts ConversationContext (DEC11: the snapshot, with the status of now). */
export interface ConversationContext {
  type: ContextType;
  id: string;
  title: string;
  status: string;
  price_minor: number | null;
  is_negotiable: boolean | null;
  budget_minor: number | null;
  thumbnail: ImageSet | null;
  available: boolean;
}

/** contracts PublicProfileSummary. */
export interface PartySummary {
  id: string;
  display_name: string;
  avatar: ImageSet | null;
  college: CatalogRef | null;
  joined_month: string;
}

/** contracts ConversationSummary. */
export interface ConversationSummary {
  id: string;
  role: ConversationRole;
  context: ConversationContext;
  other_party: PartySummary;
  /** DEC89: false while the other party's profile is hidden (no link, avatar or college). */
  other_party_available: boolean;
  /** DEC90: the last message's first 80 code points on one line, or null (none yet). */
  last_message_preview: string | null;
  /** DEC90: the reader wrote the last message («أنت:» before the preview). */
  last_message_mine: boolean;
  /** DEC91 d: the last message's images (0 to 3): «صورة», «صورتان», «3 صور» without text. */
  last_message_image_count: number;
  /** DEC93 h: the amount of the last message's offer card («عرض سعر: 350 ريال»), or null. */
  last_message_offer_amount: number | null;
  /** The last message's type (contracts MessageType), or null without messages. */
  last_message_type: string | null;
  last_seq: number;
  unread_count: number;
  last_activity_at: string;
}

/** contracts ConversationDetail. */
export interface ConversationDetail extends Omit<
  ConversationSummary,
  | "last_message_preview"
  | "last_message_mine"
  | "last_message_image_count"
  | "last_message_offer_amount"
  | "last_message_type"
  | "unread_count"
  | "last_activity_at"
> {
  my_last_read_seq: number;
  /** DEC119 e: the other party's account is finally deleted; their name is «عضو سابق». */
  other_party_deleted: boolean;
  /**
   * DEC95 b (task 5.7): the caller blocked the other party («حظرتَ هذا العضو», «رفع الحظر»). Never
   * true for the blocked member, who sees the same neutral line (capabilities, reason blocked).
   */
  blocked_by_me: boolean;
  capabilities: ConversationCapabilities;
}

export interface ConversationPage {
  items: ConversationSummary[];
  nextCursor: string | null;
  conversationCount: number;
  unreadIncomingTotal: number;
}

export interface ConversationsContext extends GuardContext {
  db: AppDb;
  /** NEXT_PUBLIC_SUPABASE_URL, for the public image URLs. */
  supabaseUrl: string;
}

export interface InboxContext extends ConversationsContext {
  appSecret: string;
}

export interface InboxRequest {
  q: string | null;
  /** DEC104: the conversations with this member only. */
  otherId: string | null;
  cursor: string | null;
  limit: number;
}

interface SummaryRow {
  conversation_id: string;
  role: ConversationRole;
  context_type: ContextType;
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
  last_seq: string;
}

interface InboxRow extends SummaryRow {
  unread_count: number;
  last_activity_at: Date;
  activity_key: string;
  last_message_preview: string | null;
  last_message_mine: boolean;
  last_message_image_count: number;
  last_message_offer_amount: number | null;
  last_message_type: string | null;
}

interface DetailRow extends SummaryRow {
  current_price_minor: number | null;
  current_is_negotiable: boolean | null;
  current_budget_minor: number | null;
  my_last_read_seq: string;
  has_pending_offer: boolean;
  blocked: boolean;
  blocked_by_me: boolean;
  deal_open: boolean;
  deal_exists: boolean;
  deal_here: boolean;
  other_deleted: boolean;
}

// joined_month in Riyadh time, as the other pages show it (BR14). last_seq is a bigint: text.
const SUMMARY_COLUMNS = `conversation_id, role, context_type, context_id, title, price_minor,
  is_negotiable, budget_minor, thumbnail_media_id, thumbnail_ready, context_status,
  context_available, other_id, other_display_name, other_visible, other_college_id,
  other_college_key, other_college_label_ar, other_college_label_en,
  pg_catalog.to_char(other_joined_at at time zone 'Asia/Riyadh', 'YYYY-MM') as other_joined_month,
  other_avatar_media_id, last_seq::text as last_seq`;

const INBOX_COLUMNS = `${SUMMARY_COLUMNS}, unread_count, last_activity_at, activity_key,
  last_message_preview, last_message_mine, last_message_image_count, last_message_offer_amount, last_message_type`;

const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, current_price_minor, current_is_negotiable,
  current_budget_minor, my_last_read_seq::text as my_last_read_seq, has_pending_offer,
  blocked, blocked_by_me, deal_open, deal_exists, deal_here, other_deleted`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function contextOf(row: SummaryRow, supabaseUrl: string): ConversationContext {
  return {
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
  };
}

function partyOf(row: SummaryRow, supabaseUrl: string): PartySummary {
  return {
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
  };
}

function detailOf(row: DetailRow, supabaseUrl: string): ConversationDetail {
  const context = contextOf(row, supabaseUrl);
  return {
    id: row.conversation_id,
    role: row.role,
    context,
    other_party: partyOf(row, supabaseUrl),
    other_party_available: row.other_visible,
    other_party_deleted: row.other_deleted,
    last_seq: Number(row.last_seq),
    my_last_read_seq: Number(row.my_last_read_seq),
    blocked_by_me: row.blocked_by_me,
    capabilities: conversationCapabilities({
      role: row.role,
      contextType: row.context_type,
      contextOpen: context.available && row.context_status === "active",
      otherAvailable: row.other_visible,
      priceMinor: row.current_price_minor,
      isNegotiable: row.current_is_negotiable,
      budgetMinor: row.current_budget_minor,
      pendingOffer: row.has_pending_offer,
      blocked: row.blocked,
      dealOpen: row.deal_open,
      dealExists: row.deal_exists,
    }),
  };
}

export interface DetailWithReference {
  conversation: ConversationDetail;
  /**
   * Task 5.5: today's price or budget (the offer dialog's reference; the context card keeps the
   * snapshot, DEC11). For the page only: API053's answer stays the contract's ConversationDetail.
   */
  referenceMinor: number | null;
  /**
   * Task 6.1 (the owner's addition 1): the context has a deal that is not cancelled in another
   * conversation; once it is confirmed (sold, found), this one shows one line instead of the offer
   * and deal buttons. For the page only, as referenceMinor.
   */
  dealElsewhere: boolean;
  /**
   * DEC105 b and c: the WhatsApp button (buyer, available), the line before the seller replies
   * (after_reply), the seller's line (shown), or nothing. For the page only, as dealElsewhere.
   */
  whatsapp: WhatsAppState;
}

/** One conversation of the session member with today's reference, or null. */
export async function readDetailWithReference(
  tx: Tx,
  id: string,
  supabaseUrl: string,
): Promise<DetailWithReference | null> {
  const result = await tx.query<DetailRow>(
    `select ${DETAIL_COLUMNS} from app.conversation_detail($1)`,
    [id],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  return {
    conversation: detailOf(row, supabaseUrl),
    referenceMinor:
      row.context_type === "listing" ? row.current_price_minor : row.current_budget_minor,
    dealElsewhere: row.deal_exists && !row.deal_here,
    whatsapp: await whatsAppStateIn(tx, id),
  };
}

/** One conversation of the session member, read in their transaction, or null. */
export async function readDetail(
  tx: Tx,
  id: string,
  supabaseUrl: string,
): Promise<ConversationDetail | null> {
  return (await readDetailWithReference(tx, id, supabaseUrl))?.conversation ?? null;
}

export interface StartedConversation {
  conversation: ConversationDetail;
  /** false for an existing conversation: the route answers 200 instead of 201. */
  created: boolean;
}

/** API051: starts a conversation on a listing or a wanted request, or returns the caller's. */
export async function startConversation(
  request: Request,
  ctx: ConversationsContext,
): Promise<StartedConversation> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const body = await readJson(request, ConversationStartBody);
  const listingId = body.listing_id ?? null;
  const wantedId = body.wanted_id ?? null;
  if (listingId === null && wantedId === null) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "listing_id", code: "required" }],
    });
  }
  if (listingId !== null && wantedId !== null) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "wanted_id", code: "one_context" }],
    });
  }

  // DEC72: the whole body may run again; it does everything through tx, with the same input.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ conversation_id: string; created: boolean }>(
      "select conversation_id, created from app.start_conversation($1::uuid, $2::uuid)",
      [listingId, wantedId],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.start_conversation returned no row");
    const conversation = await readDetail(tx, row.conversation_id, ctx.supabaseUrl);
    if (conversation === null) throw new Error("the started conversation is not readable");
    return { conversation, created: row.created };
  });
}

/** API053: one conversation of the session member; NOT_FOUND for anyone else. */
export async function readConversation(
  ctx: ConversationsContext,
  id: string,
): Promise<ConversationDetail> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const conversation = await ctx.db.withActor(identity.claims, ctx.traceId, (tx) =>
    readDetail(tx, id, ctx.supabaseUrl),
  );
  if (conversation === null) throw new ApiError("NOT_FOUND");
  return conversation;
}

/** API052's query: q, the cursor and the limit (BAD_REQUEST with the field code). */
export function inboxRequest(params: URLSearchParams): InboxRequest {
  const parsed = parseInboxQuery(params.get("q"));
  if (!parsed.ok) throw new ApiError("BAD_REQUEST", { fieldErrors: [parsed.error] });
  const cursor = params.get("cursor");
  const other = params.get("other_id");
  if (other !== null && other !== "" && !UUID.test(other)) {
    throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: "other_id", code: "invalid" }] });
  }
  return {
    q: parsed.q,
    otherId: other === null || other === "" ? null : other.toLowerCase(),
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

function cursorFilters(q: string | null, otherId: string | null): Record<string, unknown> {
  return otherId === null ? { list: "conversations", q } : { list: "conversations", q, otherId };
}

function afterOf(
  appSecret: string,
  cursor: string | null,
  q: string | null,
  otherId: string | null,
): [string, string] | [null, null] {
  if (cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, cursor, cursorFilters(q, otherId));
  const [key, id] = keys;
  if (keys.length !== 2 || typeof key !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [key, id];
}

/** API052: one page of the member's inbox, latest activity first, with the two counts. */
export async function readMyConversations(
  ctx: InboxContext,
  request: InboxRequest,
): Promise<ConversationPage> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const after = afterOf(ctx.appSecret, request.cursor, request.q, request.otherId);
  const { rows, counts } = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const list = await tx.query<InboxRow>(
      `select ${INBOX_COLUMNS} from app.my_conversations($1, $2, $3::uuid, $4, $5::uuid)`,
      [request.q, after[0], after[1], request.limit + 1, request.otherId],
    );
    const meta = await tx.query<{ conversation_count: number; unread_incoming_total: number }>(
      "select conversation_count, unread_incoming_total from app.my_conversation_counts()",
    );
    return { rows: list.rows, counts: meta.rows[0] };
  });
  const page = rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map((row): ConversationSummary => ({
      id: row.conversation_id,
      role: row.role,
      context: contextOf(row, ctx.supabaseUrl),
      other_party: partyOf(row, ctx.supabaseUrl),
      other_party_available: row.other_visible,
      last_message_preview: row.last_message_preview,
      last_message_mine: row.last_message_mine,
      last_message_image_count: row.last_message_image_count,
      last_message_offer_amount: row.last_message_offer_amount,
      last_message_type: row.last_message_type,
      last_seq: Number(row.last_seq),
      unread_count: row.unread_count,
      last_activity_at: row.last_activity_at.toISOString(),
    })),
    nextCursor:
      rows.length > request.limit && last !== undefined
        ? encodeCursor(
            ctx.appSecret,
            [last.activity_key, last.conversation_id],
            cursorFilters(request.q, request.otherId),
          )
        : null,
    conversationCount: counts?.conversation_count ?? 0,
    unreadIncomingTotal: counts?.unread_incoming_total ?? 0,
  };
}
