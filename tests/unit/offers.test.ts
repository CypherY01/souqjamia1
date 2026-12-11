// Task 5.5 (DEC93): the offer rules shared by the dialog and the server. TC14 and TC73 at the UI
// boundary (the integration tests cover the API and the database), FR35's actions by role, DEC93
// a's state of now, and BR33's pending_offer_exists capability.
import { describe, expect, it } from "vitest";
import {
  allowedOfferActions,
  conversationCapabilities,
  OFFER_MAX_MINOR,
  OFFER_MIN_MINOR,
  offerAmountError,
  offerStatusAt,
  parseOfferAmount,
} from "@souq/domain";

describe("TC73 Offer SAR 0.99, 1 and 50,000 at UI and API boundaries", () => {
  it("rejects 0.99 and accepts the exact bounds", () => {
    // DEC98: whole riyals, so 0.99 is a fraction before it is too small.
    expect(parseOfferAmount("0.99")).toEqual({ ok: false, error: "too_many_decimals" });
    expect(parseOfferAmount("1")).toEqual({ ok: true, halalas: 100 });
    expect(parseOfferAmount("50000")).toEqual({ ok: true, halalas: 5_000_000 });
    expect(parseOfferAmount("50000.5")).toEqual({ ok: false, error: "too_many_decimals" });
    expect(parseOfferAmount("50001")).toEqual({ ok: false, error: "too_large" });
    expect(offerAmountError(35_050)).toBe("too_many_decimals");
    expect(offerAmountError(99)).toBe("too_small");
    expect(offerAmountError(OFFER_MIN_MINOR)).toBeNull();
    expect(offerAmountError(OFFER_MAX_MINOR)).toBeNull();
    expect(offerAmountError(OFFER_MAX_MINOR + 1)).toBe("too_big");
  });

  it("accepts Arabic-Indic digits and never rounds (DEC50, DEC98)", () => {
    expect(parseOfferAmount("٣٥٠")).toEqual({ ok: true, halalas: 35_000 });
    expect(parseOfferAmount("٣٥٠٫٥٠")).toEqual({ ok: false, error: "too_many_decimals" });
  });
});

describe("TC14 Offer zero, a negative amount and a valid amount", () => {
  it("refuses zero and a negative amount, accepts a valid one", () => {
    expect(parseOfferAmount("0")).toEqual({ ok: false, error: "too_small" });
    expect(parseOfferAmount("-5")).toEqual({ ok: false, error: "invalid" });
    expect(parseOfferAmount("")).toEqual({ ok: false, error: "empty" });
    expect(parseOfferAmount("300")).toEqual({ ok: true, halalas: 30_000 });
    expect(offerAmountError(0)).toBe("too_small");
    expect(offerAmountError(-100)).toBe("too_small");
  });
});

describe("FR35, BR13: the actions of an offer by role", () => {
  it("the seller accepts or rejects, the buyer withdraws, only while pending", () => {
    expect(allowedOfferActions("pending", false)).toEqual(["accept", "reject"]);
    expect(allowedOfferActions("pending", true)).toEqual(["withdraw"]);
    for (const status of ["accepted", "rejected", "withdrawn", "expired", "cancelled"] as const) {
      expect(allowedOfferActions(status, false)).toEqual([]);
      expect(allowedOfferActions(status, true)).toEqual([]);
    }
  });
});

describe("DEC93 a: the state of now", () => {
  it("a pending offer past its end is expired, other states stay", () => {
    const end = new Date("2026-12-04T10:00:00Z");
    expect(offerStatusAt("pending", end, new Date("2026-12-04T09:59:59Z"))).toBe("pending");
    expect(offerStatusAt("pending", end, end)).toBe("expired");
    expect(offerStatusAt("accepted", end, new Date("2026-12-05T00:00:00Z"))).toBe("accepted");
  });
});

describe("BR33: one pending offer per conversation in the capabilities", () => {
  const base = {
    role: "buyer" as const,
    contextType: "listing" as const,
    contextOpen: true,
    otherAvailable: true,
    priceMinor: 35_000,
    isNegotiable: true,
    budgetMinor: null,
  };

  it("a pending offer disables a new one with pending_offer_exists", () => {
    expect(conversationCapabilities(base).can_offer).toBe(true);
    const pending = conversationCapabilities({ ...base, pendingOffer: true });
    expect(pending.can_offer).toBe(false);
    expect(pending.disabled_reasons.offer).toBe("pending_offer_exists");
  });

  it("the earlier reasons win (closed, free, not negotiable)", () => {
    expect(
      conversationCapabilities({ ...base, contextOpen: false, pendingOffer: true }).disabled_reasons
        .offer,
    ).toBe("context_closed");
    expect(
      conversationCapabilities({ ...base, isNegotiable: false, pendingOffer: true })
        .disabled_reasons.offer,
    ).toBe("not_negotiable");
  });
});
