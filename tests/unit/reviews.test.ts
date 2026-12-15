// Task 6.2 (DEC108): the shared review rules (packages/domain/src/reviews.ts) and the deal's
// review capability. FR47, BR18, DEC16, DEC108, TC50.
import { describe, expect, it } from "vitest";
import {
  REVIEW_COMMENT_MAX,
  canReview,
  dealCapabilities,
  isReviewRating,
  parseReviewComment,
  reviewDeadline,
  reviewPublishesAt,
} from "@souq/domain";
import { formatRating } from "@souq/i18n";

const DAY = 86_400_000;
const completed = new Date("2026-12-01T09:00:00.000Z");

describe("TC50 the stars", () => {
  it.each([1, 2, 3, 4, 5])("TC50 %i is a rating", (value) => {
    expect(isReviewRating(value)).toBe(true);
  });

  it.each([0, 6, 4.5, -1, Number.NaN, "5", null, undefined, true])(
    "TC50 %s is not a rating",
    (value) => {
      expect(isReviewRating(value)).toBe(false);
    },
  );
});

describe("DEC108 e the comment", () => {
  it("DEC108 e absent, null, empty and blank are no comment", () => {
    for (const input of [undefined, null, "", "   \n  "]) {
      expect(parseReviewComment(input)).toEqual({ ok: true, value: null });
    }
  });

  it("DEC108 e trimmed and NFC, line breaks kept", () => {
    expect(parseReviewComment("  سطر\r\nثان  ")).toEqual({ ok: true, value: "سطر\nثان" });
    expect(parseReviewComment("e\u0301")).toEqual({ ok: true, value: "\u00e9" });
  });

  it("DEC108 e 500 code points pass, 501 are too_big", () => {
    expect(parseReviewComment("ب".repeat(REVIEW_COMMENT_MAX)).ok).toBe(true);
    expect(parseReviewComment("ب".repeat(REVIEW_COMMENT_MAX + 1))).toEqual({
      ok: false,
      error: "too_big",
    });
  });
});

describe("BR18 and DEC108 a: the dates", () => {
  it("BR18 thirty days to review, DEC108 a fourteen to show", () => {
    expect(reviewDeadline(completed).getTime() - completed.getTime()).toBe(30 * DAY);
    expect(reviewPublishesAt(completed).getTime() - completed.getTime()).toBe(14 * DAY);
  });

  it("BR18 a party may review a completed deal once, within the thirty days", () => {
    const base = { completed: true, completedAt: completed, reviewed: false };
    expect(canReview({ ...base, now: new Date(completed.getTime() + 29 * DAY) })).toBe(true);
    expect(canReview({ ...base, now: new Date(completed.getTime() + 31 * DAY) })).toBe(false);
    expect(canReview({ ...base, reviewed: true, now: completed })).toBe(false);
    expect(canReview({ ...base, completed: false, now: completed })).toBe(false);
    expect(canReview({ ...base, completedAt: null, now: completed })).toBe(false);
  });

  it("FR47 the deal's capability follows the review", () => {
    const input = {
      status: "completed" as const,
      readerIsBuyer: true,
      otherAvailable: true,
      completedAt: completed,
      now: new Date(completed.getTime() + DAY),
    };
    expect(dealCapabilities(input).can_review).toBe(true);
    expect(dealCapabilities({ ...input, reviewed: true }).can_review).toBe(false);
  });
});

describe("DEC108 b the average", () => {
  it("DEC108 b one decimal, Western digits", () => {
    expect(formatRating(4.5)).toBe("4.5");
    expect(formatRating(4)).toBe("4.0");
    expect(() => formatRating(0)).toThrow(RangeError);
    expect(() => formatRating(5.5)).toThrow(RangeError);
  });
});
