// Task 5.1: the contact button in each of its states, inbox rows (no message, unread, a hidden
// party with an unavailable context), the context card, the other party with and without the
// profile link (DEC89) and the new-conversation state (FR32). The press of «تواصل» needs a
// listing in the database, so its outcome is shown as a failure only; E2E covers the flow
// (tests/e2e/conversations.spec.ts).
import { t } from "@souq/i18n";
import { ContactButton } from "../../../components/conversations/ContactButton";
import { ContextCard } from "../../../components/conversations/ContextCard";
import { ConversationList } from "../../../components/conversations/ConversationList";
import { NewConversation } from "../../../components/conversations/NewConversation";
import { MemberSummary } from "../../../components/profile/MemberSummary";
import type {
  ConversationContext,
  ConversationSummary,
  PartySummary,
} from "../../../lib/conversations/conversations";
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

function summary(id: string, overrides: Partial<ConversationSummary>): ConversationSummary {
  return {
    id,
    role: "buyer",
    context: listingContext,
    other_party: party,
    other_party_available: true,
    last_message_preview: null,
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
    </div>
  );
}
