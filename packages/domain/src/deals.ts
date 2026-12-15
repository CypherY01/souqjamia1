// Task 6.1 (plan/task-6.1.md, DEC106): the rules of a deal that the browser and the server share.
// The database decides (app.create_deal, app.confirm_deal, app.cancel_deal); these only say what
// the reader may do now, so the page shows the right buttons (FR66, DEC16, DEC33, DEC56).
import type { DealCancelReason, DealStatus } from "./enums.ts";
import { canReview } from "./reviews.ts";

/** DEC16: seven days for the buyer's confirmation. */
export const DEAL_LIFETIME_DAYS = 7;
/** DEC40, DEC106 a: a sold listing or closed request takes a deal for 30 days. */
export const DEAL_CLOSED_WINDOW_DAYS = 30;
/** BR18: a review within 30 days of completion (task 6.2). */
export const DEAL_REVIEW_DAYS = 30;
/** DEC106 c: new deals per seller and hour (success quota DEC106:hour). */
export const DEAL_CREATES_PER_HOUR = 10;

const DAY_MS = 86_400_000;

/** DEC106 g: a pending deal past its end is cancelled with timeout, in every read. */
export function dealStatusAt(status: DealStatus, expiresAt: Date, now: Date): DealStatus {
  return status === "pending" && expiresAt.getTime() <= now.getTime() ? "cancelled" : status;
}

export function dealReasonAt(
  status: DealStatus,
  reason: DealCancelReason | null,
  expiresAt: Date,
  now: Date,
): DealCancelReason | null {
  return status === "pending" && expiresAt.getTime() <= now.getTime() ? "timeout" : reason;
}

export interface DealCapabilityInput {
  /** The state of now (dealStatusAt). */
  status: DealStatus;
  readerIsBuyer: boolean;
  /** The other party's profile is visible (DEC89: a hidden party, no confirmation). */
  otherAvailable: boolean;
  completedAt: Date | null;
  /** Task 6.2: the reader already reviewed this deal (one review per party, BR18). */
  reviewed?: boolean;
  /** Task 6.2: the time of the read, for the 30 days of BR18 (default: now). */
  now?: Date;
}

/** contracts Deal.capabilities. */
export interface DealCapabilities {
  can_confirm: boolean;
  can_cancel: boolean;
  can_review: boolean;
  review_deadline: string | null;
}

/**
 * FR66, DEC33, DEC56: the buyer confirms a pending deal (the seller confirmed it when creating
 * it), while the seller is visible; either party cancels a pending deal. A block changes neither
 * (DEC12, DEC39, the owner's addition 2). Reviews open with task 6.2.
 */
export function dealCapabilities(input: DealCapabilityInput): DealCapabilities {
  const pending = input.status === "pending";
  return {
    can_confirm: pending && input.readerIsBuyer && input.otherAvailable,
    can_cancel: pending,
    // Task 6.2 (BR18): completed, not reviewed yet, within 30 days of completion.
    can_review: canReview({
      completed: input.status === "completed",
      completedAt: input.completedAt,
      reviewed: input.reviewed ?? false,
      now: input.now ?? new Date(),
    }),
    review_deadline:
      input.status === "completed" && input.completedAt !== null
        ? new Date(input.completedAt.getTime() + DEAL_REVIEW_DAYS * DAY_MS).toISOString()
        : null,
  };
}

/**
 * DEC107 a: a deal's badge. A deal cancelled with timeout (seven days without confirmation) is
 * "expired" («منتهية»), not "cancelled"; the stored state stays cancelled (DEC33).
 */
export type DealBadge = DealStatus | "expired";

export function dealBadge(status: DealStatus, reason: DealCancelReason | null): DealBadge {
  return status === "cancelled" && reason === "timeout" ? "expired" : status;
}

/** DEC107 b: API067's status filter, the badges in the order «صفقاتي» shows them. */
export const DEAL_LIST_FILTERS = ["pending", "completed", "cancelled", "expired"] as const;
export type DealListFilter = (typeof DEAL_LIST_FILTERS)[number];
