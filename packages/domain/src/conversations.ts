// Task 5.1 (plan/task-5.1.md): conversations. FR28, FR30, FR33, BR29, DEC11, DEC89, RL06. The
// database has the same limits in 20261129090000_conversations.sql (app.start_conversation), and
// tests/integration/conversations.test.ts reaches them.
import { countChars, normalizeText } from "./text.ts";

/** RL06 (DEC89): new conversations a member may start per hour and per day. */
export const RL06_PER_HOUR = 20;
export const RL06_PER_DAY = 50;
/** API052's q (owner item e): the same raw guard as the market's (FR07). */
export const INBOX_QUERY_RAW_MAX = 400;

/** contracts ConversationRole. */
export const CONVERSATION_ROLES = ["buyer", "seller"] as const;
export type ConversationRole = (typeof CONVERSATION_ROLES)[number];

/** contracts ContextType. */
export const CONTEXT_TYPES = ["listing", "wanted"] as const;
export type ContextType = (typeof CONTEXT_TYPES)[number];

/** The reasons of contracts DisabledReason that a conversation's actions can give (task 5.1). */
export type ConversationDisabledReason =
  | "party_unavailable"
  | "context_closed"
  | "not_buyer"
  | "not_seller"
  | "free_item"
  | "not_negotiable"
  | "no_budget";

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
}

/** contracts ConversationCapabilities. */
export interface ConversationCapabilities {
  can_message: boolean;
  can_offer: boolean;
  can_propose_meetup: boolean;
  can_create_deal: boolean;
  disabled_reasons: {
    message?: ConversationDisabledReason;
    offer?: ConversationDisabledReason;
    meetup?: ConversationDisabledReason;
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

/**
 * What the reader may do in a conversation now (owner item c: every rule known today; the
 * buttons come with their tasks 5.2, 5.5, 5.6 and 6.1). The first reason wins, in this order:
 *  - message: the other party hidden (DEC89 party_unavailable). A closed context keeps text open
 *    (DEC11). Blocks join in task 5.7.
 *  - offer (FR33): a hidden party, a closed context, then the contextual buyer only, with a
 *    positive negotiable price or a positive stated budget.
 *  - meetup: a hidden party, then an open context.
 *  - deal: a hidden party, the seller only, then an open context (task 6.1 adds its rules).
 */
export function conversationCapabilities(
  input: ConversationCapabilityInput,
): ConversationCapabilities {
  const reasons: ConversationCapabilities["disabled_reasons"] = {};
  const party = input.otherAvailable ? null : "party_unavailable";
  const closed = input.contextOpen ? null : "context_closed";

  const message = party;
  const offer = party ?? closed ?? offerReason(input);
  const meetup = party ?? closed;
  const deal = party ?? (input.role === "seller" ? null : "not_seller") ?? closed;

  if (message !== null) reasons.message = message;
  if (offer !== null) reasons.offer = offer;
  if (meetup !== null) reasons.meetup = meetup;
  if (deal !== null) reasons.deal = deal;
  return {
    can_message: message === null,
    can_offer: offer === null,
    can_propose_meetup: meetup === null,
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
