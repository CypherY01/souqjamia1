// Task 5.1 (plan/task-5.1.md): conversations. FR28, FR30, FR33, BR29, DEC11, DEC89, RL06. The
// database has the same limits in 20261129090000_conversations.sql (app.start_conversation), and
// tests/integration/conversations.test.ts reaches them.
// Task 5.2 (plan/task-5.2.md): messages. FR31, FR64, DEC90, RL07. The same limits are in
// 20261130090000_messages.sql (app.message_body, app.send_message), and
// tests/integration/messages.test.ts reaches them.
import { parseDescriptionText, type ListingTextResult } from "./listing.ts";
import { countChars, normalizeText } from "./text.ts";

/** RL06 (DEC89): new conversations a member may start per hour and per day. */
export const RL06_PER_HOUR = 20;
export const RL06_PER_DAY = 50;
/** API052's q (owner item e): the same raw guard as the market's (FR07). */
export const INBOX_QUERY_RAW_MAX = 400;

/** Chapter 08 Message: text is 1-2000 code points after NFC and trim (line breaks kept). */
export const MESSAGE_BODY_MIN = 1;
export const MESSAGE_BODY_MAX = 2000;
/** RL07 (spec, DEC90): per member a minute and a day, per conversation a minute (both parties). */
export const RL07_MEMBER_PER_MINUTE = 30;
export const RL07_MEMBER_PER_DAY = 2000;
export const RL07_CONVERSATION_PER_MINUTE = 10;
/** API054's limit (spec: at most 50). */
export const MESSAGES_PAGE_MAX = 50;
/** DEC90: the inbox preview is the last message's first 80 code points, on one line. */
export const MESSAGE_PREVIEW_CHARS = 80;
/**
 * DEC21, DEC91 (task 5.3): at most three images in a message; with images the text is optional.
 * The same limit is in 20261130150000_chat_images.sql (app.send_message, message_attachment).
 */
export const MESSAGE_MAX_IMAGES = 3;

/**
 * API055's text: CR LF and CR as LF, NFC, outer trim, 1-2000 code points, no control or bidi
 * embedding character (TAB and LF allowed). `value` is what the database stores.
 */
export function parseMessageBody(input: string): ListingTextResult {
  return parseDescriptionText(input, MESSAGE_BODY_MIN, MESSAGE_BODY_MAX);
}

export type MessageInputResult =
  | { readonly ok: true; readonly body: string | null; readonly mediaIds: readonly string[] }
  | { readonly ok: false; readonly field: "body" | "media_ids"; readonly error: string };

/**
 * API055's input (FR31, DEC21, DEC91 a): at most three distinct images; with images the text is
 * optional (an empty or blank text is none), without them it is required (parseMessageBody).
 * app.send_message checks the same again.
 */
export function parseMessageInput(
  body: string | undefined,
  mediaIds: readonly string[] | undefined,
): MessageInputResult {
  const media = mediaIds ?? [];
  if (media.length > MESSAGE_MAX_IMAGES) return { ok: false, field: "media_ids", error: "too_big" };
  if (new Set(media).size !== media.length) {
    return { ok: false, field: "media_ids", error: "duplicate" };
  }
  if (body === undefined) {
    return media.length > 0
      ? { ok: true, body: null, mediaIds: media }
      : { ok: false, field: "body", error: "required" };
  }
  const text = parseMessageBody(body);
  if (text.ok) return { ok: true, body: text.value, mediaIds: media };
  if (text.error === "required" && media.length > 0) {
    return { ok: true, body: null, mediaIds: media };
  }
  return { ok: false, field: "body", error: text.error };
}

/** contracts ConversationRole. */
export const CONVERSATION_ROLES = ["buyer", "seller"] as const;
export type ConversationRole = (typeof CONVERSATION_ROLES)[number];

/** contracts ContextType. */
export const CONTEXT_TYPES = ["listing", "wanted"] as const;
export type ContextType = (typeof CONTEXT_TYPES)[number];

/** The reasons of contracts DisabledReason that a conversation's actions can give (task 5.1). */
export type ConversationDisabledReason =
  | "party_unavailable"
  | "blocked"
  | "context_closed"
  | "not_buyer"
  | "not_seller"
  | "free_item"
  | "not_negotiable"
  | "no_budget"
  | "pending_offer_exists"
  | "deal_exists";

export interface ConversationCapabilityInput {
  role: ConversationRole;
  contextType: ContextType;
  /** The context is active now (a request by DEC87) and the public may see it. */
  contextOpen: boolean;
  /** The other party's profile is visible (not suspended, banned, awaiting deletion, deleted). */
  otherAvailable: boolean;
  /** The listing's current price and negotiability, or null for a request. */
  priceMinor: number | null;
  isNegotiable: boolean | null;
  /** The request's current budget, or null (no stated budget, or a listing). */
  budgetMinor: number | null;
  /** BR33 (task 5.5): a pending offer, not past its end, is in the conversation. */
  pendingOffer?: boolean;
  /** BR30, DEC95 (task 5.7): a block in either direction between the two parties. */
  blocked?: boolean;
  /**
   * DEC106 a, DEC40 (task 6.1): the context takes a new deal now (a listing active or sold within
   * 30 days, a request active or closed within 30 days of its first closure). When left out, the
   * deal follows contextOpen.
   */
  dealOpen?: boolean;
  /** BR35, DEC106 f (task 6.1): the context has a deal that is not cancelled, in any conversation. */
  dealExists?: boolean;
}

/** contracts ConversationCapabilities. */
export interface ConversationCapabilities {
  can_message: boolean;
  can_offer: boolean;
  can_create_deal: boolean;
  disabled_reasons: {
    message?: ConversationDisabledReason;
    offer?: ConversationDisabledReason;
    deal?: ConversationDisabledReason;
  };
}

function offerReason(input: ConversationCapabilityInput): ConversationDisabledReason | null {
  if (input.role !== "buyer") return "not_buyer";
  if (input.contextType === "listing") {
    if (input.priceMinor === null || input.priceMinor === 0) return "free_item";
    if (input.isNegotiable !== true) return "not_negotiable";
    return null;
  }
  if (input.budgetMinor === null) return "no_budget";
  if (input.budgetMinor === 0) return "free_item";
  return null;
}

function partyReason(input: ConversationCapabilityInput): ConversationDisabledReason | null {
  if (!input.otherAvailable) return "party_unavailable";
  return input.blocked === true ? "blocked" : null;
}

function pendingReason(input: ConversationCapabilityInput): ConversationDisabledReason | null {
  return input.pendingOffer === true ? "pending_offer_exists" : null;
}

/**
 * What the reader may do in a conversation now (owner item c: every rule known today; the
 * buttons come with their tasks 5.2, 5.5 and 6.1; DEC96 removed meetups). The first reason wins, in this order:
 *  - message: the other party hidden (DEC89 party_unavailable; API055 refuses with FORBIDDEN,
 *    DEC90), then a block in either direction (BR30, DEC95: blocked, the same reason for both
 *    parties, whoever blocked). A closed context keeps text open (DEC11).
 *  - offer (FR33): a hidden party, a closed context, then the contextual buyer only, with a
 *    positive negotiable price or a positive stated budget, and no pending offer (BR33, 5.5).
 *  - deal (task 6.1, DEC106): a hidden party, a block, the seller only, a deal on the context
 *    (deal_exists, BR35), then a context that takes a deal (DEC40, DEC106 a: a sold listing or
 *    closed request within 30 days still does). A block never cancels a pending deal (DEC39).
 *  - offer: the block right after the hidden party, as for the message.
 */
export function conversationCapabilities(
  input: ConversationCapabilityInput,
): ConversationCapabilities {
  const reasons: ConversationCapabilities["disabled_reasons"] = {};
  const party = partyReason(input);
  const closed = input.contextOpen ? null : "context_closed";

  const message = party;
  const offer = party ?? closed ?? offerReason(input) ?? pendingReason(input);
  const deal =
    party ??
    (input.role === "seller" ? null : "not_seller") ??
    (input.dealExists === true ? "deal_exists" : null) ??
    ((input.dealOpen ?? input.contextOpen) ? null : "context_closed");

  if (message !== null) reasons.message = message;
  if (offer !== null) reasons.offer = offer;
  if (deal !== null) reasons.deal = deal;
  return {
    can_message: message === null,
    can_offer: offer === null,
    can_create_deal: deal === null,
    disabled_reasons: reasons,
  };
}

export type InboxQueryResult =
  { ok: true; q: string | null } | { ok: false; error: { field: "q"; code: "too_big" } };

/** API052's q: NFC and trimmed, empty is none; the database normalizes it further (DEC67). */
export function parseInboxQuery(raw: string | null): InboxQueryResult {
  if (raw === null) return { ok: true, q: null };
  const q = normalizeText(raw);
  if (q === "") return { ok: true, q: null };
  if (countChars(q) > INBOX_QUERY_RAW_MAX)
    return { ok: false, error: { field: "q", code: "too_big" } };
  return { ok: true, q };
}
