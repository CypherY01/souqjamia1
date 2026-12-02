// Task 5.6 (DEC94): the meetup rules shared by the dialog and the server. TC16 and TC46 at the UI
// boundary (Riyadh time to UTC, midnight, the 30-minute and 30-day limits), TC47's late flag,
// DEC44's place text, and the capability's meetup_limit_reached.
import { describe, expect, it } from "vitest";
import {
  allowedMeetupActions,
  conversationCapabilities,
  isLateCancel,
  meetupCancellable,
  meetupStatusAt,
  meetupTimeError,
  parseMeetupNote,
  parsePlaceText,
  riyadhToUtc,
} from "@souq/domain";

describe("TC16 Past meeting time, midnight boundary and timezone differences", () => {
  it("converts Riyadh time to UTC, midnight included", () => {
    expect(riyadhToUtc("2026-12-10", "00:00")?.toISOString()).toBe("2026-12-09T21:00:00.000Z");
    expect(riyadhToUtc("2026-12-10", "23:59")?.toISOString()).toBe("2026-12-10T20:59:00.000Z");
    expect(riyadhToUtc("2026-02-30", "10:00")).toBeNull();
    expect(riyadhToUtc("2026-12-10", "24:00")).toBeNull();
    expect(riyadhToUtc("10/12/2026", "10:00")).toBeNull();
  });

  it("refuses a past time", () => {
    const now = new Date("2026-12-02T09:00:00Z");
    expect(meetupTimeError(new Date("2026-12-02T08:59:00Z"), now)).toBe("too_soon");
  });
});

describe("TC46 Meeting 29 minutes ahead, the 30 day limit and midnight", () => {
  const now = new Date("2026-12-02T09:00:00Z");
  it("29 minutes is too soon, 30 minutes and 30 days are allowed, beyond is too late", () => {
    expect(meetupTimeError(new Date(now.getTime() + 29 * 60_000), now)).toBe("too_soon");
    expect(meetupTimeError(new Date(now.getTime() + 30 * 60_000), now)).toBeNull();
    expect(meetupTimeError(new Date(now.getTime() + 30 * 86_400_000), now)).toBeNull();
    expect(meetupTimeError(new Date(now.getTime() + 30 * 86_400_000 + 60_000), now)).toBe(
      "too_late",
    );
  });
});

describe("TC47 Late cancellation (attendance declarations are Phase 2, DEC47)", () => {
  const at = new Date("2026-12-05T18:00:00Z");
  it("is late from one hour before the time on", () => {
    expect(isLateCancel(at, new Date("2026-12-05T16:59:59Z"))).toBe(false);
    expect(isLateCancel(at, new Date("2026-12-05T17:00:00Z"))).toBe(true);
    expect(isLateCancel(at, new Date("2026-12-05T19:00:00Z"))).toBe(true);
  });

  it("an accepted meeting may be cancelled until 24 hours after it, a proposal until its time", () => {
    expect(meetupCancellable("accepted", at, new Date("2026-12-06T18:00:00Z"))).toBe(true);
    expect(meetupCancellable("accepted", at, new Date("2026-12-06T18:00:01Z"))).toBe(false);
    expect(meetupCancellable("proposed", at, new Date("2026-12-05T17:59:59Z"))).toBe(true);
    expect(meetupCancellable("proposed", at, at)).toBe(false);
  });
});

describe("FR39, BR34, DEC94 b: actions and the state of now", () => {
  const at = new Date("2026-12-05T18:00:00Z");
  const before = new Date("2026-12-05T10:00:00Z");
  it("the recipient accepts or rejects before the time; both cancel", () => {
    expect(allowedMeetupActions("proposed", true, at, before)).toEqual([
      "accept",
      "reject",
      "cancel",
    ]);
    expect(allowedMeetupActions("proposed", false, at, before)).toEqual(["cancel"]);
    expect(allowedMeetupActions("accepted", true, at, before)).toEqual(["cancel"]);
    expect(allowedMeetupActions("rejected", true, at, before)).toEqual([]);
  });

  it("an unanswered proposal past its time is expired and has no action", () => {
    expect(meetupStatusAt("proposed", at, at)).toBe("expired");
    expect(allowedMeetupActions("proposed", true, at, at)).toEqual([]);
  });
});

describe("DEC44, DEC94 a: the place text and the note", () => {
  it("keeps one line of 1 to 120 characters", () => {
    expect(parsePlaceText("  مدخل المكتبة العامة  ")).toEqual({
      ok: true,
      value: "مدخل المكتبة العامة",
    });
    expect(parsePlaceText("   ")).toEqual({ ok: false, error: "required" });
    expect(parsePlaceText("أ".repeat(121))).toEqual({ ok: false, error: "too_big" });
    expect(parsePlaceText("سطر\nثانٍ")).toEqual({ ok: false, error: "invalid_format" });
  });

  it("an empty note is none, a long one is refused", () => {
    expect(parseMeetupNote("")).toEqual({ ok: true, value: null });
    expect(parseMeetupNote("ب".repeat(501))).toEqual({ ok: false, error: "too_big" });
  });
});

describe("DEC94 e: four future meetups per conversation", () => {
  it("disables a new proposal with meetup_limit_reached; a closed context comes first", () => {
    const base = {
      role: "seller" as const,
      contextType: "listing" as const,
      contextOpen: true,
      otherAvailable: true,
      priceMinor: 0,
      isNegotiable: false,
      budgetMinor: null,
    };
    expect(conversationCapabilities(base).can_propose_meetup).toBe(true);
    expect(conversationCapabilities({ ...base, futureMeetups: 4 }).disabled_reasons.meetup).toBe(
      "meetup_limit_reached",
    );
    expect(
      conversationCapabilities({ ...base, futureMeetups: 4, contextOpen: false }).disabled_reasons
        .meetup,
    ).toBe("context_closed");
  });
});
