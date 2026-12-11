// Task 5.5 (plan/task-5.5.md, DEC93): price offers. FR33 to FR36, FR65, BR09, BR12, BR13, BR33,
// DEC15, TC14, TC73. The site takes no payment: an accepted offer is a preliminary price
// agreement only, it reserves nothing (FR36, BR12, DEC93 g).
import type { OfferStatus } from "./enums.ts";
import { parseAmount, wholeRiyalsError, type ParseAmountError } from "./money.ts";

/** BR09, TC73: 1 SAR. */
export const OFFER_MIN_MINOR = 100;
/** BR09, TC73: 50,000 SAR. */
export const OFFER_MAX_MINOR = 5_000_000;
/** DEC15, BR33: an offer lasts 72 hours. */
export const OFFER_LIFETIME_HOURS = 72;
/** RL08 (DEC93 e): created offers per conversation and per member, per hour. */
export const OFFER_RATE_CONVERSATION_HOUR = 10;
export const OFFER_RATE_MEMBER_HOUR = 60;

export type OfferAmountError = ParseAmountError | "too_small";

export type OfferAmountResult =
  | { readonly ok: true; readonly halalas: number }
  | { readonly ok: false; readonly error: OfferAmountError };

/**
 * An offer typed in whole riyals (Arabic-Indic digits accepted, DEC50, DEC98), 1 to 50,000 SAR,
 * as halalas. Never rounds (TC73: 0.99 is too_small, 1 and 50,000 are accepted).
 */
export function parseOfferAmount(input: string): OfferAmountResult {
  const parsed = parseAmount(input);
  if (!parsed.ok) return parsed;
  if (parsed.halalas < OFFER_MIN_MINOR) return { ok: false, error: "too_small" };
  if (parsed.halalas > OFFER_MAX_MINOR) return { ok: false, error: "too_large" };
  return parsed;
}

/** The server's check of API057's amount_minor (an integer already): the contract's field code. */
export function offerAmountError(
  amountMinor: number,
): "too_small" | "too_big" | "too_many_decimals" | null {
  if (amountMinor < OFFER_MIN_MINOR) return "too_small";
  if (amountMinor > OFFER_MAX_MINOR) return "too_big";
  return wholeRiyalsError(amountMinor);
}

/** DEC93 a: a pending offer past its end is expired, in every read (as the database does). */
export function offerStatusAt(status: OfferStatus, expiresAt: Date, now: Date): OfferStatus {
  return status === "pending" && expiresAt.getTime() <= now.getTime() ? "expired" : status;
}

export type OfferAction = "accept" | "reject" | "withdraw";

/**
 * FR35, BR13, UC11: what the reader may do with an offer now. Only a pending offer (in the state
 * of now) has actions: the seller accepts or rejects, the buyer (its sender) withdraws.
 */
export function allowedOfferActions(
  status: OfferStatus,
  readerIsBuyer: boolean,
): readonly OfferAction[] {
  if (status !== "pending") return [];
  return readerIsBuyer ? ["withdraw"] : ["accept", "reject"];
}
