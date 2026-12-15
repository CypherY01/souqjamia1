// Task 6.2 (plan/task-6.2.md, DEC108): the review rules that the browser and the server share.
// The database decides (app.create_review, review_once, review_comment_rules); these only parse
// the input the same way and say what the reader may do now (FR47, BR18, DEC16, DEC108).
import { parseDescriptionText, type ListingTextResult } from "./listing.ts";

/** BR18: integer stars from 1 to 5 (TC50). */
export const REVIEW_RATING_MIN = 1;
export const REVIEW_RATING_MAX = 5;
/** DEC108 e: an optional comment of at most 500 code points after NFC and trimming. */
export const REVIEW_COMMENT_MAX = 500;
/** BR18: a review within 30 days of the deal's completion. */
export const REVIEW_WINDOW_DAYS = 30;
/** DEC108 a: a review shows once both reviewed, or 14 days after completion. */
export const REVIEW_PUBLISH_DAYS = 14;

const DAY_MS = 86_400_000;

/** BR18, TC50: an integer from 1 to 5, nothing else. */
export function isReviewRating(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= REVIEW_RATING_MIN &&
    value <= REVIEW_RATING_MAX
  );
}

export type ReviewCommentResult =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: string };

/**
 * DEC108 e: the comment as stored: line breaks kept, NFC, trimmed; an empty or blank comment is
 * none (null); more than 500 code points is too_long.
 */
export function parseReviewComment(input: string | null | undefined): ReviewCommentResult {
  if (input === null || input === undefined) return { ok: true, value: null };
  const text: ListingTextResult = parseDescriptionText(input, 1, REVIEW_COMMENT_MAX);
  if (text.ok) return { ok: true, value: text.value };
  if (text.error === "required") return { ok: true, value: null };
  return { ok: false, error: text.error };
}

/** BR18: the last moment a party may review (30 days after completion). */
export function reviewDeadline(completedAt: Date): Date {
  return new Date(completedAt.getTime() + REVIEW_WINDOW_DAYS * DAY_MS);
}

/** DEC108 a: when a review shows without the other party's review. */
export function reviewPublishesAt(completedAt: Date): Date {
  return new Date(completedAt.getTime() + REVIEW_PUBLISH_DAYS * DAY_MS);
}

/** BR18: whether a party may still review: completed, not reviewed yet, within the 30 days. */
export function canReview(input: {
  completed: boolean;
  completedAt: Date | null;
  reviewed: boolean;
  now: Date;
}): boolean {
  return (
    input.completed &&
    input.completedAt !== null &&
    !input.reviewed &&
    input.now.getTime() <= reviewDeadline(input.completedAt).getTime()
  );
}
