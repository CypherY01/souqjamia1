// Task 6.1 (DEC106): the deal rules shared by the card and the server, and the deal capability of
// a conversation. The integration tests (tests/integration/deals.test.ts) cover the API and the
// database; these cover what the page shows.
import { describe, expect, it } from "vitest";
import {
  conversationCapabilities,
  DEAL_CREATES_PER_HOUR,
  DEAL_LIFETIME_DAYS,
  DEAL_LIST_FILTERS,
  dealBadge,
  dealCapabilities,
  dealReasonAt,
  dealStatusAt,
  type ConversationCapabilityInput,
} from "@souq/domain";
import { inboxPreview } from "../../apps/web/components/conversations/inboxPreview.ts";

const listingSeller: ConversationCapabilityInput = {
  role: "seller",
  contextType: "listing",
  contextOpen: true,
  otherAvailable: true,
  priceMinor: 35000,
  isNegotiable: true,
  budgetMinor: null,
};

describe("DEC106 g: the state of now", () => {
  const end = new Date("2026-12-19T09:00:00Z");
  it("a pending deal at or past its end is cancelled with timeout", () => {
    expect(dealStatusAt("pending", end, new Date("2026-12-19T08:59:59Z"))).toBe("pending");
    expect(dealStatusAt("pending", end, end)).toBe("cancelled");
    expect(dealReasonAt("pending", null, end, end)).toBe("timeout");
    expect(dealReasonAt("pending", null, end, new Date("2026-12-18T00:00:00Z"))).toBeNull();
  });
  it("a completed or cancelled deal keeps its state and reason", () => {
    expect(dealStatusAt("completed", end, new Date("2027-01-01T00:00:00Z"))).toBe("completed");
    expect(dealReasonAt("cancelled", "by_buyer", end, new Date("2027-01-01T00:00:00Z"))).toBe(
      "by_buyer",
    );
  });
  it("DEC16 seven days, DEC106 c ten creations an hour", () => {
    expect(DEAL_LIFETIME_DAYS).toBe(7);
    expect(DEAL_CREATES_PER_HOUR).toBe(10);
  });
});

describe("DEC107: «منتهية»", () => {
  it("a deal cancelled with timeout shows «منتهية», any other cancellation «ملغاة»", () => {
    expect(dealBadge("cancelled", "timeout")).toBe("expired");
    expect(dealBadge("cancelled", "by_buyer")).toBe("cancelled");
    expect(dealBadge("cancelled", "by_seller")).toBe("cancelled");
    expect(dealBadge("cancelled", "account_restricted")).toBe("cancelled");
    expect(dealBadge("pending", null)).toBe("pending");
    expect(dealBadge("completed", null)).toBe("completed");
  });
  it("«صفقاتي» has four filters in order, the same as the contract's DealListFilter", () => {
    expect(DEAL_LIST_FILTERS).toEqual(["pending", "completed", "cancelled", "expired"]);
  });
});

describe("FR66, DEC33, DEC56: what each party may do with a deal", () => {
  const base = { readerIsBuyer: true, otherAvailable: true, completedAt: null };
  it("the buyer confirms and cancels a pending deal; the seller cancels only", () => {
    expect(dealCapabilities({ ...base, status: "pending" })).toEqual({
      can_confirm: true,
      can_cancel: true,
      can_review: false,
      review_deadline: null,
    });
    expect(dealCapabilities({ ...base, status: "pending", readerIsBuyer: false })).toMatchObject({
      can_confirm: false,
      can_cancel: true,
    });
  });
  it("DEC89 a hidden seller: no confirmation, cancellation stays", () => {
    expect(dealCapabilities({ ...base, status: "pending", otherAvailable: false })).toMatchObject({
      can_confirm: false,
      can_cancel: true,
    });
  });
  it("a completed deal can be reviewed until its deadline 30 days on (task 6.2, BR18)", () => {
    const completedAt = new Date("2026-12-12T10:00:00Z");
    const now = new Date("2026-12-13T10:00:00Z");
    expect(dealCapabilities({ ...base, status: "completed", completedAt, now })).toEqual({
      can_confirm: false,
      can_cancel: false,
      can_review: true,
      review_deadline: "2027-01-11T10:00:00.000Z",
    });
    expect(
      dealCapabilities({ ...base, status: "completed", completedAt, now, reviewed: true }),
    ).toMatchObject({ can_review: false });
    expect(dealCapabilities({ ...base, status: "cancelled" })).toMatchObject({
      can_confirm: false,
      can_cancel: false,
      review_deadline: null,
    });
  });
});

describe("DEC106 a, f: the deal capability of a conversation", () => {
  it("the seller of an open listing may record a deal; the buyer may not", () => {
    expect(conversationCapabilities(listingSeller).can_create_deal).toBe(true);
    expect(
      conversationCapabilities({ ...listingSeller, role: "buyer" }).disabled_reasons.deal,
    ).toBe("not_seller");
  });
  it("BR35 a deal on the context hides the button with deal_exists", () => {
    const caps = conversationCapabilities({ ...listingSeller, dealExists: true });
    expect(caps.can_create_deal).toBe(false);
    expect(caps.disabled_reasons.deal).toBe("deal_exists");
  });
  it("DEC106 a a sold listing within 30 days still takes a deal (dealOpen), past them not", () => {
    expect(
      conversationCapabilities({ ...listingSeller, contextOpen: false, dealOpen: true })
        .can_create_deal,
    ).toBe(true);
    expect(
      conversationCapabilities({ ...listingSeller, contextOpen: false, dealOpen: false })
        .disabled_reasons.deal,
    ).toBe("context_closed");
  });
  it("BR30 a block refuses a new deal; a hidden party too", () => {
    expect(
      conversationCapabilities({ ...listingSeller, blocked: true }).disabled_reasons.deal,
    ).toBe("blocked");
    expect(
      conversationCapabilities({ ...listingSeller, otherAvailable: false }).disabled_reasons.deal,
    ).toBe("party_unavailable");
  });
});

describe("DEC106 d: the inbox preview of a deal card", () => {
  it("says «بيعة مسجّلة» with no amount", () => {
    expect(
      inboxPreview({
        last_seq: 4,
        last_message_preview: null,
        last_message_image_count: 0,
        last_message_offer_amount: null,
        last_message_type: "deal",
      }),
    ).toEqual({ kind: "deal" });
  });
});
