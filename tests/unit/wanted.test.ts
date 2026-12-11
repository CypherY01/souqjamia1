// Task 4.6 (plan/task-4.6.md): the wanted request rules of @souq/domain. FR25 to FR27, UC08, UC09,
// BR37, DEC18, DEC19, DEC87, TC37, TC38. The database's side is tests/integration/wanted.test.ts.
import { describe, expect, it } from "vitest";
import {
  allowedWantedActions,
  budgetKindOf,
  canEditWanted,
  MY_WANTED_TABS,
  parseWantedBudget,
  parseWantedDescription,
  parseWantedParams,
  parseWantedTitle,
  WANTED_DESCRIPTION_MAX,
  WANTED_TITLE_MAX,
  wantedFieldErrors,
  wantedReopenDeadline,
  wantedReopenedExpiry,
  wantedSearchParams,
} from "@souq/domain";

const DAY = 86_400_000;
const created = "2026-01-01T00:00:00.000Z";
const day = (n: number) => new Date(Date.parse(created) + n * DAY).toISOString();

describe("TC37 wanted budgets null, zero and 50,000 and text limits", () => {
  it("TC37 null is no stated budget and zero a free item, apart from any amount", () => {
    expect(parseWantedBudget("none", "")).toEqual({ ok: true, budget: null });
    expect(parseWantedBudget("none", "350")).toEqual({ ok: true, budget: null });
    expect(parseWantedBudget("free", "")).toEqual({ ok: true, budget: 0 });
    expect(parseWantedBudget("amount", "50000")).toEqual({ ok: true, budget: 5_000_000 });
    expect(parseWantedBudget("amount", "٣٥٠")).toEqual({ ok: true, budget: 35_000 });
    expect(budgetKindOf(null)).toBe("none");
    expect(budgetKindOf(0)).toBe("free");
    expect(budgetKindOf(100)).toBe("amount");
  });

  it("TC37 DEC98 an amount is more than zero, at most 50,000 whole riyals, never rounded", () => {
    expect(parseWantedBudget("amount", "0")).toEqual({ ok: false, error: "too_small" });
    expect(parseWantedBudget("amount", "1")).toEqual({ ok: true, budget: 100 });
    expect(parseWantedBudget("amount", "50001")).toEqual({ ok: false, error: "too_large" });
    expect(parseWantedBudget("amount", "50000.5")).toEqual({
      ok: false,
      error: "too_many_decimals",
    });
    expect(parseWantedBudget("amount", "10.50")).toEqual({
      ok: false,
      error: "too_many_decimals",
    });
    expect(parseWantedBudget("amount", "")).toEqual({ ok: false, error: "empty" });
    expect(parseWantedBudget("amount", "-5")).toEqual({ ok: false, error: "invalid" });
  });

  it("TC37 the title is 5 to 100 and the description 10 to 1000 code points after NFC and trim", () => {
    expect(parseWantedTitle("abcd")).toEqual({ ok: false, error: "too_small" });
    expect(parseWantedTitle(" abcde ")).toEqual({ ok: true, value: "abcde" });
    expect(parseWantedTitle("ب".repeat(WANTED_TITLE_MAX)).ok).toBe(true);
    expect(parseWantedTitle("ب".repeat(WANTED_TITLE_MAX + 1))).toEqual({
      ok: false,
      error: "too_big",
    });
    // Four code points outside the BMP are four characters, not eight UTF-16 units.
    expect(parseWantedTitle("\u{1F4DA}".repeat(5)).ok).toBe(true);
    expect(parseWantedTitle("")).toEqual({ ok: false, error: "required" });
    expect(parseWantedTitle("سطر\nآخر")).toEqual({ ok: false, error: "invalid_format" });

    expect(parseWantedDescription("123456789")).toEqual({ ok: false, error: "too_small" });
    expect(parseWantedDescription("سطر أول\r\nسطر ثانٍ")).toEqual({
      ok: true,
      value: "سطر أول\nسطر ثانٍ",
    });
    expect(parseWantedDescription("ب".repeat(WANTED_DESCRIPTION_MAX)).ok).toBe(true);
    expect(parseWantedDescription("ب".repeat(WANTED_DESCRIPTION_MAX + 1))).toEqual({
      ok: false,
      error: "too_big",
    });
    expect(wantedFieldErrors({ title: "abc", description: "قصير" })).toEqual([
      { field: "title", code: "too_small" },
      { field: "description", code: "too_small" },
    ]);
    expect(wantedFieldErrors({})).toEqual([]);
  });
});

describe("TC38 DEC101 expiry at day 30, first and second reopening and day 60", () => {
  it("DEC19 DEC101 the window is 30 days from the first closure and never after day 60", () => {
    expect(wantedReopenDeadline(day(10), created)).toBe(day(40));
    expect(wantedReopenDeadline(day(30), created)).toBe(day(60));
    expect(wantedReopenDeadline(day(45), created)).toBe(day(60));
    // The new end is the earlier of now + 30 days and creation + 60 days.
    expect(wantedReopenedExpiry(day(20), created)).toBe(day(50));
    expect(wantedReopenedExpiry(day(31), created)).toBe(day(60));
  });

  it("DEC87 the actions of each state, once, and none while hidden", () => {
    const now = Date.parse(day(61));
    expect(
      allowedWantedActions(
        { status: "active", reopen_available_until: null, moderation_hidden: false },
        now,
      ),
    ).toEqual(["found", "close"]);
    for (const status of ["found", "closed"] as const) {
      expect(
        allowedWantedActions(
          { status, reopen_available_until: day(90), moderation_hidden: false },
          now,
        ),
      ).toEqual(["reopen"]);
      // Reopened once already, or past the deadline: the server sends null, or a past time.
      expect(
        allowedWantedActions(
          { status, reopen_available_until: null, moderation_hidden: false },
          now,
        ),
      ).toEqual([]);
      expect(
        allowedWantedActions(
          { status, reopen_available_until: day(60), moderation_hidden: false },
          now,
        ),
      ).toEqual([]);
    }
    expect(
      allowedWantedActions(
        { status: "active", reopen_available_until: null, moderation_hidden: true },
        now,
      ),
    ).toEqual([]);
    expect(
      canEditWanted({ status: "active", reopen_available_until: null, moderation_hidden: false }),
    ).toBe(true);
    expect(
      canEditWanted({ status: "found", reopen_available_until: day(90), moderation_hidden: false }),
    ).toBe(false);
    expect(
      canEditWanted({ status: "active", reopen_available_until: null, moderation_hidden: true }),
    ).toBe(false);
    expect(MY_WANTED_TABS).toEqual(["active", "found", "closed"]);
  });
});

describe("FR25: the filters of /wanted and API042", () => {
  it("FR25 the filters are parsed with every problem at once, and kept in the URL", () => {
    const ok = parseWantedParams(
      new URLSearchParams({
        q: " لابتوب ",
        category: "electronics",
        // DEC96: the meeting-point filter is gone; an old link with it is still read.
        location: "0B3B2D00-0000-4000-8000-000000000001",
        urgent: "true",
      }),
    );
    expect(ok).toEqual({
      ok: true,
      filters: {
        q: "لابتوب",
        category: "electronics",
        urgent: true,
      },
    });
    if (ok.ok) {
      expect(wantedSearchParams(ok.filters).toString()).toBe(
        new URLSearchParams({
          q: "لابتوب",
          category: "electronics",
          urgent: "true",
        }).toString(),
      );
    }
    expect(parseWantedParams(new URLSearchParams({ urgent: "false" }))).toMatchObject({
      ok: true,
      filters: { urgent: false },
    });
    expect(parseWantedParams(new URLSearchParams({ category: "x", urgent: "yes" }))).toEqual({
      ok: false,
      errors: [
        { field: "category", code: "invalid_value" },
        { field: "urgent", code: "invalid_value" },
      ],
    });
  });
});
