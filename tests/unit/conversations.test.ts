// Task 5.1 (plan/task-5.1.md, owner item c): the capabilities of a conversation and API052's q.
// FR33, DEC11, DEC89. Task 5.2: the text of a message (DEC90). Task 5.3: text or images (DEC91).
import { describe, expect, it } from "vitest";
import {
  conversationCapabilities,
  INBOX_QUERY_RAW_MAX,
  MESSAGE_BODY_MAX,
  MESSAGE_MAX_IMAGES,
  MESSAGES_PAGE_MAX,
  parseInboxQuery,
  parseMessageBody,
  parseMessageInput,
  type ConversationCapabilityInput,
} from "@souq/domain";
import { imageCountText } from "../../apps/web/components/conversations/imageCount.ts";
import { inboxPreview } from "../../apps/web/components/conversations/inboxPreview.ts";

const listingBuyer: ConversationCapabilityInput = {
  role: "buyer",
  contextType: "listing",
  contextOpen: true,
  otherAvailable: true,
  priceMinor: 35000,
  isNegotiable: true,
  budgetMinor: null,
};

describe("conversationCapabilities (owner item c)", () => {
  it("FR33 the buyer of an open, negotiable, priced listing may do everything but the deal", () => {
    expect(conversationCapabilities(listingBuyer)).toEqual({
      can_message: true,
      can_offer: true,
      can_create_deal: false,
      disabled_reasons: { deal: "not_seller" },
    });
  });

  it("FR33 the seller may not offer, and may create the deal", () => {
    expect(conversationCapabilities({ ...listingBuyer, role: "seller" })).toEqual({
      can_message: true,
      can_offer: false,
      can_create_deal: true,
      disabled_reasons: { offer: "not_buyer" },
    });
  });

  it("FR33 a free item and a fixed price stop offers only", () => {
    expect(conversationCapabilities({ ...listingBuyer, priceMinor: 0 }).disabled_reasons).toEqual({
      offer: "free_item",
      deal: "not_seller",
    });
    expect(
      conversationCapabilities({ ...listingBuyer, isNegotiable: false }).disabled_reasons.offer,
    ).toBe("not_negotiable");
  });

  it("FR33 a wanted request's buyer offers with a positive stated budget", () => {
    const wanted = { ...listingBuyer, contextType: "wanted" as const, priceMinor: null };
    expect(conversationCapabilities({ ...wanted, budgetMinor: 20000 }).can_offer).toBe(true);
    expect(conversationCapabilities({ ...wanted, budgetMinor: null }).disabled_reasons.offer).toBe(
      "no_budget",
    );
    expect(conversationCapabilities({ ...wanted, budgetMinor: 0 }).disabled_reasons.offer).toBe(
      "free_item",
    );
  });

  it("DEC11 a closed context keeps the text open and stops offers and the deal", () => {
    expect(
      conversationCapabilities({ ...listingBuyer, role: "seller", contextOpen: false }),
    ).toEqual({
      can_message: true,
      can_offer: false,
      can_create_deal: false,
      disabled_reasons: {
        offer: "context_closed",
        deal: "context_closed",
      },
    });
  });

  it("DEC89 a hidden other party stops everything with party_unavailable", () => {
    expect(conversationCapabilities({ ...listingBuyer, otherAvailable: false })).toEqual({
      can_message: false,
      can_offer: false,
      can_create_deal: false,
      disabled_reasons: {
        message: "party_unavailable",
        offer: "party_unavailable",
        deal: "party_unavailable",
      },
    });
  });

  it("BR30 DEC95 b a block in either direction stops everything with blocked", () => {
    expect(conversationCapabilities({ ...listingBuyer, blocked: true })).toEqual({
      can_message: false,
      can_offer: false,
      can_create_deal: false,
      disabled_reasons: {
        message: "blocked",
        offer: "blocked",
        deal: "blocked",
      },
    });
  });

  it("DEC89 before DEC95 a hidden blocked party reads party_unavailable", () => {
    const caps = conversationCapabilities({
      ...listingBuyer,
      otherAvailable: false,
      blocked: true,
    });
    expect(caps.disabled_reasons.message).toBe("party_unavailable");
  });
});

describe("parseInboxQuery (API052, owner item e)", () => {
  it("absent and empty after trimming are no query; text is NFC and trimmed", () => {
    expect(parseInboxQuery(null)).toEqual({ ok: true, q: null });
    expect(parseInboxQuery("   ")).toEqual({ ok: true, q: null });
    expect(parseInboxQuery("  دراجة ")).toEqual({ ok: true, q: "دراجة" });
  });

  it("over the raw guard is too_big", () => {
    expect(parseInboxQuery("ا".repeat(INBOX_QUERY_RAW_MAX))).toMatchObject({ ok: true });
    expect(parseInboxQuery("ا".repeat(INBOX_QUERY_RAW_MAX + 1))).toEqual({
      ok: false,
      error: { field: "q", code: "too_big" },
    });
  });
});

// Task 5.2 (chapter 08 Message, DEC90): the text rule the server checks before the database.
describe("parseMessageBody (task 5.2)", () => {
  it("chapter 08 keeps line breaks, trims, applies NFC and counts code points to 2000", () => {
    expect(parseMessageBody("  سطر\r\nآخر  ")).toEqual({ ok: true, value: "سطر\nآخر" });
    expect(parseMessageBody("   ")).toEqual({ ok: false, error: "required" });
    expect(parseMessageBody("😀".repeat(MESSAGE_BODY_MAX)).ok).toBe(true);
    expect(parseMessageBody("😀".repeat(MESSAGE_BODY_MAX + 1))).toEqual({
      ok: false,
      error: "too_big",
    });
    expect(parseMessageBody(`نص${String.fromCodePoint(0x2066)}`)).toEqual({
      ok: false,
      error: "invalid_format",
    });
    // e + COMBINING ACUTE ACCENT becomes one code point (NFC).
    expect(parseMessageBody(`e${String.fromCodePoint(0x0301)}`)).toEqual({
      ok: true,
      value: String.fromCodePoint(0x00e9),
    });
  });

  it("RL07 and the page limits are the spec's", () => {
    expect([MESSAGE_BODY_MAX, MESSAGES_PAGE_MAX]).toEqual([2000, 50]);
  });
});

describe("parseMessageInput (task 5.3, DEC21, DEC91 a)", () => {
  const a = "0b9f6a39-3c4e-4c51-9f7e-0d2b8a4d1e11";
  const b = "0b9f6a39-3c4e-4c51-9f7e-0d2b8a4d1e12";
  it("text alone, images alone, or both; a blank text with images is none", () => {
    expect(parseMessageInput(" نص ", undefined)).toEqual({ ok: true, body: "نص", mediaIds: [] });
    expect(parseMessageInput(undefined, [a])).toEqual({ ok: true, body: null, mediaIds: [a] });
    expect(parseMessageInput("   ", [a, b])).toEqual({ ok: true, body: null, mediaIds: [a, b] });
    expect(parseMessageInput("مع صورة", [a])).toEqual({
      ok: true,
      body: "مع صورة",
      mediaIds: [a],
    });
  });
  it("no text and no image is body required; more than three or a repeat is refused", () => {
    expect(MESSAGE_MAX_IMAGES).toBe(3);
    expect(parseMessageInput(undefined, [])).toEqual({
      ok: false,
      field: "body",
      error: "required",
    });
    expect(parseMessageInput("  ", undefined)).toEqual({
      ok: false,
      field: "body",
      error: "required",
    });
    expect(parseMessageInput("x", [a, b, a])).toEqual({
      ok: false,
      field: "media_ids",
      error: "duplicate",
    });
    expect(parseMessageInput(undefined, ["1", "2", "3", "4"])).toEqual({
      ok: false,
      field: "media_ids",
      error: "too_big",
    });
    expect(parseMessageInput("x".repeat(MESSAGE_BODY_MAX + 1), [a])).toEqual({
      ok: false,
      field: "body",
      error: "too_big",
    });
  });
});

describe("DEC91 d: the inbox text of an image message without text", () => {
  it("one, two or three images", () => {
    expect([1, 2, 3].map(imageCountText)).toEqual(["صورة", "صورتان", "3 صور"]);
  });
});

describe("item ي (task m1): an inbox card's preview", () => {
  const none = {
    last_seq: 3,
    last_message_preview: null,
    last_message_image_count: 0,
    last_message_offer_amount: null,
    last_message_type: null,
  };
  it("item ي «لا رسائل بعد» only at last_seq 0, a preview for every message type otherwise", () => {
    expect(inboxPreview({ ...none, last_seq: 0 })).toEqual({ kind: "none" });
    expect(
      inboxPreview({ ...none, last_message_preview: "مرحبا", last_message_type: "text" }),
    ).toEqual({
      kind: "text",
      text: "مرحبا",
    });
    expect(
      inboxPreview({ ...none, last_message_image_count: 2, last_message_type: "image" }),
    ).toEqual({ kind: "images", count: 2 });
    expect(
      inboxPreview({ ...none, last_message_offer_amount: 35000, last_message_type: "offer" }),
    ).toEqual({ kind: "offer", amount: 35000 });
    expect(inboxPreview({ ...none, last_message_type: "system" })).toEqual({ kind: "system" });
    // A message with nothing to preview (its rows gone) still never says «لا رسائل بعد».
    expect(inboxPreview(none)).toEqual({ kind: "message" });
  });
});
