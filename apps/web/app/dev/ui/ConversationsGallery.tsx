// Task 5.1: the contact button in each of its states, inbox rows (no message, unread, a hidden
// party with an unavailable context), the context card, the other party with and without the
// profile link (DEC89) and the new-conversation state (FR32). The press of «تواصل» needs a
// listing in the database, so its outcome is shown as a failure only; E2E covers the flow
// (tests/e2e/conversations.spec.ts). Task 5.2: the message thread (the «رسائل جديدة» separator,
// a sending, a saved and a failed message with its retry), an empty one, and the disabled box of a
// hidden party; the buttons send nothing here (tests/e2e/messages.spec.ts covers them). Task 5.5:
// the offer card in each state and the offer button, enabled and disabled (tests/e2e/offers.spec.ts
// covers the requests). DEC96: the conversation page's one safety line (SafetyLine); the meetup
// cards of task 5.6 left with the feature.
// Task 5.7: «حظر هذا العضو», the blocker's «حظرتَ هذا العضو» with «رفع الحظر», the neutral line
// both parties see instead of the box (DEC95 b), «تواصل» disabled by a block, and the block list
// with a visible and a hidden member and its empty state; nothing is sent here.
import { t } from "@souq/i18n";
import { ConversationMenu } from "../../../components/conversations/ConversationMenu";
import { BlocksList } from "../../../components/conversations/BlocksList";
import { ContactButton } from "../../../components/conversations/ContactButton";
import { ContextCard } from "../../../components/conversations/ContextCard";
import { MessageThread } from "../../../components/conversations/MessageThread";
import { SafetyLine } from "../../../components/conversations/SafetyLine";
import { ConversationList } from "../../../components/conversations/ConversationList";
import { NewConversation } from "../../../components/conversations/NewConversation";
import { DealCard } from "../../../components/conversations/DealCard";
import { DealDialog } from "../../../components/conversations/DealDialog";
import { OfferCard } from "../../../components/conversations/OfferCard";
import { OfferDialog } from "../../../components/conversations/OfferDialog";
import { MemberSummary } from "../../../components/profile/MemberSummary";
import type {
  ConversationContext,
  ConversationSummary,
  PartySummary,
} from "../../../lib/conversations/conversations";
import type { DealCard as DealCardData } from "../../../lib/deals/deals";
import type { Message } from "../../../lib/conversations/messages";
import type { Offer } from "../../../lib/offers/offers";
import styles from "./page.module.css";

const CONTEXT_ID = "00000000-0000-4000-8000-000000000011";

const party: PartySummary = {
  id: "00000000-0000-4000-8000-000000000012",
  display_name: t("dev.conversations.partyName"),
  avatar: null,
  college: {
    id: "00000000-0000-4000-8000-000000000003",
    key: "fixture-1",
    label_ar: "كلية تجريبية 1",
    label_en: null,
  },
  joined_month: "2026-11",
  student_badge: false,
};

const listingContext: ConversationContext = {
  type: "listing",
  id: CONTEXT_ID,
  title: t("dev.conversations.title"),
  status: "active",
  price_minor: 35000,
  is_negotiable: true,
  budget_minor: null,
  thumbnail: null,
  available: true,
};

const wantedContext: ConversationContext = {
  ...listingContext,
  type: "wanted",
  status: "found",
  price_minor: null,
  is_negotiable: null,
};

const unavailableContext: ConversationContext = { ...listingContext, available: false };

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000031";
const ME_ID = "00000000-0000-4000-8000-000000000032";

function message(seq: number, mine: boolean, body: string): Message {
  return {
    id: `00000000-0000-4000-8000-00000000005${String(seq)}`,
    message_seq: seq,
    sender_id: mine ? ME_ID : party.id,
    type: "text",
    body,
    attachments: [],
    offer: null,
    deal: null,
    client_message_id: mine ? `00000000-0000-4000-8000-00000000006${String(seq)}` : null,
    created_at: `2026-11-29T09:0${String(seq)}:00.000Z`,
  };
}

const GALLERY_NOW = "2026-12-02T09:00:00.000Z";

const galleryOffer: Offer = {
  id: "00000000-0000-4000-8000-000000000081",
  conversation_id: CONVERSATION_ID,
  message_id: "00000000-0000-4000-8000-000000000082",
  buyer_id: party.id,
  seller_id: ME_ID,
  amount_minor: 30000,
  reference_minor: 35000,
  reference_kind: "listing_price",
  status: "pending",
  cancel_reason: null,
  expires_at: "2026-12-04T09:00:00.000Z",
  responded_at: null,
  created_at: "2026-12-01T09:00:00.000Z",
  version: 1,
};

const decided = (status: Offer["status"]): Offer => ({
  ...galleryOffer,
  status,
  version: 2,
  responded_at: "2026-12-01T10:00:00.000Z",
  cancel_reason: status === "cancelled" ? "price_changed" : null,
});

// Task 6.1: a deal card in each state (DEC106 d).
const galleryDeal: DealCardData = {
  id: "00000000-0000-4000-8000-000000000091",
  conversation_id: CONVERSATION_ID,
  seller_id: party.id,
  buyer_id: ME_ID,
  status: "pending",
  seller_confirmed_at: "2026-12-12T09:00:00.000Z",
  buyer_confirmed_at: null,
  completed_at: null,
  expires_at: "2026-12-19T09:00:00.000Z",
  cancelled_at: null,
  cancel_reason: null,
  created_at: "2026-12-12T09:00:00.000Z",
  version: 1,
  reviewed_by_me: false,
  review_received: false,
  capabilities: { can_confirm: true, can_cancel: true, can_review: false, review_deadline: null },
};

const closedDeal = (
  status: "completed" | "cancelled",
  reason: DealCardData["cancel_reason"] = null,
): DealCardData => ({
  ...galleryDeal,
  status,
  version: 2,
  buyer_confirmed_at: status === "completed" ? "2026-12-13T09:00:00.000Z" : null,
  completed_at: status === "completed" ? "2026-12-13T09:00:00.000Z" : null,
  cancelled_at: status === "cancelled" ? "2026-12-13T09:00:00.000Z" : null,
  cancel_reason: reason,
  capabilities: {
    can_confirm: false,
    can_cancel: false,
    can_review: false,
    review_deadline: status === "completed" ? "2027-01-12T09:00:00.000Z" : null,
  },
});

const threadMessages: Message[] = [
  message(1, true, t("dev.conversations.messageMine")),
  message(2, false, t("dev.conversations.messageTheirs")),
  message(3, false, t("dev.conversations.title")),
];

function summary(id: string, overrides: Partial<ConversationSummary>): ConversationSummary {
  return {
    id,
    role: "buyer",
    context: listingContext,
    other_party: party,
    other_party_available: true,
    last_message_preview: null,
    last_message_mine: false,
    last_message_image_count: 0,
    last_message_offer_amount: null,
    last_message_type: null,
    last_seq: 0,
    unread_count: 0,
    last_activity_at: "2026-11-29T09:00:00.000Z",
    ...overrides,
  };
}

export function ConversationsGallery({ now }: { now: Date }) {
  const contact = {
    contextId: CONTEXT_ID,
    title: t("dev.conversations.title"),
    returnTo: "/dev/ui",
  };
  return (
    <div className={styles.stack}>
      <p>{t("dev.conversations.contact")}</p>
      <div className={styles.stack}>
        <ContactButton {...contact} contextType="listing" canContact disabledReason={null} />
        <ContactButton
          {...contact}
          contextType="listing"
          canContact={false}
          disabledReason="sign_in_required"
        />
        <ContactButton
          {...contact}
          contextType="listing"
          canContact={false}
          disabledReason="account_restricted"
        />
        <ContactButton
          {...contact}
          contextType="listing"
          canContact={false}
          disabledReason="context_closed"
        />
        <ContactButton
          {...contact}
          contextType="listing"
          canContact={false}
          disabledReason="blocked"
        />
        <ContactButton
          {...contact}
          contextType="wanted"
          canContact={false}
          disabledReason="context_closed"
        />
        <ContactButton
          {...contact}
          contextType="listing"
          canContact
          disabledReason={null}
          initialProblem={t("conversations.contact.error.closed")}
        />
      </div>
      <p>{t("dev.conversations.list")}</p>
      <ConversationList
        now={now}
        items={[
          summary("00000000-0000-4000-8000-000000000021", {}),
          summary("00000000-0000-4000-8000-000000000022", {
            role: "seller",
            context: wantedContext,
            last_seq: 4,
            unread_count: 3,
            last_message_preview: t("dev.conversations.messageTheirs"),
          }),
          summary("00000000-0000-4000-8000-000000000024", {
            last_seq: 2,
            last_message_preview: t("dev.conversations.messageMine"),
            last_message_mine: true,
          }),
          summary("00000000-0000-4000-8000-000000000025", {
            last_seq: 5,
            unread_count: 1,
            last_message_image_count: 2,
          }),
          summary("00000000-0000-4000-8000-000000000023", {
            other_party: { ...party, college: null },
            other_party_available: false,
            context: unavailableContext,
          }),
        ]}
      />
      <p>{t("dev.conversations.context")}</p>
      <ContextCard context={listingContext} />
      <ContextCard context={{ ...wantedContext, budget_minor: null }} />
      <ContextCard context={unavailableContext} />
      <p>{t("dev.conversations.party")}</p>
      <MemberSummary member={party} showRating={false} />
      <MemberSummary member={{ ...party, college: null }} showRating={false} linked={false} />
      <p>{t("dev.conversations.welcome")}</p>
      <NewConversation />
      <p>{t("dev.conversations.thread")}</p>
      <MessageThread
        conversationId={CONVERSATION_ID}
        meId={ME_ID}
        otherName={party.display_name}
        initialMessages={threadMessages}
        lastSeq={3}
        myLastReadSeq={1}
        hasOlder
        canMessage
        disabledReason={null}
        preview={[
          {
            clientId: "00000000-0000-4000-8000-000000000041",
            body: t("dev.conversations.messageMine"),
            state: "sending",
          },
          {
            clientId: "00000000-0000-4000-8000-000000000042",
            body: t("dev.conversations.messageFailed"),
            state: "failed",
            problem: t("conversations.messages.error.failed"),
          },
        ]}
      />
      <p>{t("dev.conversations.images")}</p>
      <MessageThread
        conversationId={CONVERSATION_ID}
        meId={ME_ID}
        otherName={party.display_name}
        initialMessages={[
          {
            ...message(4, false, ""),
            type: "image",
            body: null,
            attachments: [
              { media_id: "00000000-0000-4000-8000-000000000071", position: 1, preview: null },
              { media_id: "00000000-0000-4000-8000-000000000072", position: 2, preview: null },
            ],
          },
        ]}
        lastSeq={4}
        myLastReadSeq={4}
        hasOlder={false}
        canMessage
        disabledReason={null}
        preview={[
          {
            clientId: "00000000-0000-4000-8000-000000000043",
            body: "",
            mediaIds: ["00000000-0000-4000-8000-000000000073"],
            state: "sending",
          },
        ]}
        previewImages={[
          {
            fileName: t("dev.conversations.imageFile"),
            state: {
              phase: "processing",
              uploadId: "00000000-0000-4000-8000-000000000074",
              reason: null,
              failure: null,
              retryAfter: null,
              previewUrl: null,
            },
          },
          {
            fileName: t("dev.conversations.imageFile"),
            state: {
              phase: "rejected",
              uploadId: null,
              reason: "too_large",
              failure: null,
              retryAfter: null,
              previewUrl: null,
            },
          },
        ]}
      />
      <p>{t("dev.conversations.offers")}</p>
      <div className={styles.stack}>
        <OfferCard
          offer={galleryOffer}
          meId={ME_ID}
          otherName={party.display_name}
          acceptBlocked={null}
          preview
        />
        <OfferCard
          offer={{ ...galleryOffer, buyer_id: ME_ID, seller_id: party.id }}
          meId={ME_ID}
          otherName={party.display_name}
          acceptBlocked={null}
          preview
        />
        {(["accepted", "rejected", "withdrawn", "expired", "cancelled"] as const).map((status) => (
          <OfferCard
            key={status}
            offer={decided(status)}
            meId={ME_ID}
            otherName={party.display_name}
            acceptBlocked={null}
            preview
          />
        ))}
        <OfferCard
          offer={galleryOffer}
          meId={ME_ID}
          otherName={party.display_name}
          acceptBlocked={t("offers.disabled.context_closed")}
          preview
        />
        <OfferDialog
          conversationId={CONVERSATION_ID}
          contextType="listing"
          referenceMinor={35000}
          disabledReason={null}
          preview
        />
        <OfferDialog
          conversationId={CONVERSATION_ID}
          contextType="listing"
          referenceMinor={35000}
          disabledReason={t("offers.disabled.pending_offer_exists")}
          preview
        />
      </div>
      <p>{t("dev.conversations.deals")}</p>
      <div className={styles.stack}>
        <DealCard deal={galleryDeal} meId={ME_ID} contextType="listing" preview />
        <DealCard
          deal={{
            ...galleryDeal,
            seller_id: ME_ID,
            buyer_id: party.id,
            capabilities: { ...galleryDeal.capabilities, can_confirm: false },
          }}
          meId={ME_ID}
          contextType="listing"
          preview
        />
        <DealCard
          deal={{
            ...galleryDeal,
            capabilities: { ...galleryDeal.capabilities, can_confirm: false },
          }}
          meId={ME_ID}
          contextType="listing"
          preview
        />
        <DealCard deal={closedDeal("completed")} meId={ME_ID} contextType="listing" preview />
        {(["by_seller", "by_buyer", "timeout", "account_restricted"] as const).map((reason) => (
          <DealCard
            key={reason}
            deal={closedDeal("cancelled", reason)}
            meId={ME_ID}
            contextType="listing"
            preview
          />
        ))}
        <DealDialog conversationId={CONVERSATION_ID} contextType="listing" preview />
      </div>
      <p>{t("dev.conversations.dealLine")}</p>
      <MessageThread
        conversationId="00000000-0000-4000-8000-000000000092"
        meId={ME_ID}
        otherName={party.display_name}
        initialMessages={[]}
        lastSeq={0}
        myLastReadSeq={0}
        hasOlder={false}
        canMessage={false}
        disabledReason="party_unavailable"
        role="buyer"
        closedByOther
        preview={[]}
      />
      <p>{t("dev.conversations.offerList")}</p>
      <ConversationList
        now={now}
        items={[
          summary("00000000-0000-4000-8000-000000000026", {
            role: "seller",
            last_seq: 1,
            unread_count: 1,
            last_message_offer_amount: 30000,
          }),
        ]}
      />
      <p>{t("dev.conversations.safety")}</p>
      <SafetyLine />
      <p>{t("dev.conversations.threadEmpty")}</p>
      <MessageThread
        conversationId={CONVERSATION_ID}
        meId={ME_ID}
        otherName={party.display_name}
        initialMessages={[]}
        lastSeq={0}
        myLastReadSeq={0}
        hasOlder={false}
        canMessage={false}
        disabledReason="party_unavailable"
        preview={[]}
      />
      <p>{t("dev.conversations.blocks")}</p>
      <ConversationMenu
        otherId={party.id}
        blockedByMe={false}
        otherChats
        conversationId={CONVERSATION_ID}
        preview
      />
      <ConversationMenu
        otherId={party.id}
        blockedByMe
        otherChats={false}
        conversationId={CONVERSATION_ID}
        preview
      />
      <MessageThread
        conversationId={CONVERSATION_ID}
        meId={ME_ID}
        otherName={party.display_name}
        initialMessages={[]}
        lastSeq={0}
        myLastReadSeq={0}
        hasOlder={false}
        canMessage={false}
        disabledReason="blocked"
        preview={[]}
      />
      <p>{t("dev.conversations.blockList")}</p>
      <BlocksList
        initialItems={[
          { user: { ...party, student_badge: false }, available: true, created_at: GALLERY_NOW },
          {
            user: {
              ...party,
              id: "00000000-0000-4000-8000-000000000031",
              avatar: null,
              college: null,
              student_badge: false,
            },
            available: false,
            created_at: GALLERY_NOW,
          },
        ]}
        initialCursor={null}
        preview
      />
      <BlocksList initialItems={[]} initialCursor={null} preview />
    </div>
  );
}
