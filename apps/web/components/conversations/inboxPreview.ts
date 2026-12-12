// Item ي (task m1): what an inbox card says about the last message, for every message type
// (DEC90 text, DEC91 d images, DEC93 h offer, a system message with a short fixed text; task 6.1:
// a deal card, «بيعة مسجّلة», with no amount).
// «لا رسائل بعد» only when the conversation truly has no message (last_seq = 0); a message
// without a preview of its own still says «رسالة». A plain module (unit tested).
import type { ConversationSummary } from "../../lib/conversations/conversations.ts";

export type InboxPreview =
  | { kind: "none" }
  | { kind: "offer"; amount: number }
  | { kind: "text"; text: string }
  | { kind: "images"; count: number }
  | { kind: "system" }
  | { kind: "deal" }
  | { kind: "message" };

type PreviewColumns = Pick<
  ConversationSummary,
  | "last_seq"
  | "last_message_preview"
  | "last_message_image_count"
  | "last_message_offer_amount"
  | "last_message_type"
>;

export function inboxPreview(item: PreviewColumns): InboxPreview {
  if (item.last_seq === 0) return { kind: "none" };
  if (item.last_message_offer_amount !== null) {
    return { kind: "offer", amount: item.last_message_offer_amount };
  }
  if (item.last_message_preview !== null) return { kind: "text", text: item.last_message_preview };
  if (item.last_message_image_count > 0) {
    return { kind: "images", count: item.last_message_image_count };
  }
  if (item.last_message_type === "system") return { kind: "system" };
  if (item.last_message_type === "deal") return { kind: "deal" };
  return { kind: "message" };
}
