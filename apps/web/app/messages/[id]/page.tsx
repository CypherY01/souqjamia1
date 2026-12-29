// /messages/{id} «محادثة» (task 5.1, plan/screens.md, FR28, FR32, DEC11, DEC89, API053): the other
// party (avatar, name, college; DEC89: while their profile is hidden, the name only, without a
// link, and why they cannot be written to), the context card with its snapshot and the status of
// now, then the new-conversation state (FR32). Task 5.2 (FR31, FR64, DEC90): the messages (the
// latest 50, or those before ?before=) and the writing box (MessageThread, which shows the messages
// without JavaScript too), and on wide screens the inbox beside it. A member page (the guard as
// /messages). A conversation the reader is not a party of, an unknown or malformed id are the
// same «غير متاحة» state (TC12: nothing is disclosed); a failed read has a retry; the loading
// state is loading.tsx. DEC96: one safety line under the context card (SafetyLine).
// DEC103 (task m2): one frame, the list pane beside the conversation from 1024px; the head is one
// line («المحادثة مع» and the name), the context a thin strip, the messages scroll inside their
// own area with the new-conversation line and the safety line at its top.
// DEC89: a hidden other party keeps the name only, without the profile link.
import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { t } from "@souq/i18n";
import { ConversationMenu } from "../../../components/conversations/ConversationMenu";
import { ContextCard } from "../../../components/conversations/ContextCard";
import { ConversationList } from "../../../components/conversations/ConversationList";
import { InboxPanel } from "../../../components/conversations/InboxPanel";
import { MessageThread } from "../../../components/conversations/MessageThread";
import { NewConversation } from "../../../components/conversations/NewConversation";
import { SafetyLine } from "../../../components/conversations/SafetyLine";
import { WhatsAppButton } from "../../../components/whatsapp/WhatsAppButton";
import { SafeText } from "../../../components/text/SafeText";
import { Avatar } from "../../../components/ui/Avatar";
import { InfoStrip } from "../../../components/ui/InfoStrip";
import { Alert } from "../../../components/ui/Alert";
import { iconButtonClassName, LinkButton } from "../../../components/ui/Button";
import { cx } from "../../../lib/cx";
import { ErrorState } from "../../../components/ui/States";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { loadConversationPage } from "../../../lib/conversations/pages";
import { pageNow } from "../../../lib/listings/pages";
import { routes } from "../../../lib/routes";
import page from "../../account/listings/page.module.css";
import styles from "../../../components/conversations/conversations.module.css";

export const dynamic = "force-dynamic";

// The title never carries the other party's name or the context (shared screens, history).
export const metadata: Metadata = { title: t("conversations.inbox.title") };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ConversationPage({ params, searchParams }: Props) {
  const { id } = await params;
  const rawBefore = (await searchParams).before;
  const before = Array.isArray(rawBefore) ? (rawBefore[0] ?? null) : (rawBefore ?? null);
  const auth = await requireMemberPage(routes.conversation(id));
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={page.page}>
        <h1>{t("conversations.inbox.title")}</h1>
        <Alert variant="warning" title={t(`myListings.blocked.${denial}.title`)}>
          <p>{t(`conversations.blocked.${denial}`)}</p>
        </Alert>
        <p className={page.action}>
          <LinkButton href={routes.account.home}>{t("myListings.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const result = await loadConversationPage(auth, id, before);
  const back = (
    <p>
      <LinkButton href={routes.messages} variant="ghost">
        {t("conversations.conversation.back")}
      </LinkButton>
    </p>
  );

  if (result.kind === "notFound") {
    return (
      <div className={page.page}>
        {back}
        <ErrorState
          headingLevel={1}
          title={t("conversations.conversation.notFoundTitle")}
          body={t("conversations.conversation.notFoundBody")}
          action={
            <LinkButton href={routes.messages} variant="secondary">
              {t("conversations.conversation.back")}
            </LinkButton>
          }
        />
      </div>
    );
  }
  if (result.kind === "failed") {
    return (
      <div className={page.page}>
        {back}
        <ErrorState
          headingLevel={1}
          title={t("conversations.conversation.errorTitle")}
          body={t("conversations.conversation.errorBody")}
          action={
            <LinkButton href={routes.conversation(id)} variant="secondary">
              {t("conversations.conversation.retry")}
            </LinkButton>
          }
        />
      </div>
    );
  }

  const {
    conversation,
    messages,
    inbox,
    referenceMinor,
    otherConversations,
    dealElsewhere,
    whatsapp,
  } = result;
  // Task 6.1 (the owner's addition 1): a deal confirmed in another conversation sold or found the
  // context. A listing the seller marked sold without a deal keeps m1's chip and the deal button.
  // Owner review of task wa (item 3): one small line under the name: the blocker's state (DEC95),
  // else the buyer waiting for the seller's reply or the seller's number shown (DEC105 b, f).
  const subLine = conversation.blocked_by_me
    ? t("blocks.byMe.title")
    : whatsapp === "after_reply"
      ? t("whatsapp.afterReply")
      : whatsapp === "shown"
        ? t("whatsapp.shown")
        : null;
  const closedByOther =
    dealElsewhere &&
    ((conversation.context.type === "listing" && conversation.context.status === "sold") ||
      (conversation.context.type === "wanted" && conversation.context.status === "found"));
  return (
    <div className={styles.frame} data-chat-frame="" data-chat-conversation="">
      {inbox !== null && (
        <div className={styles.side}>
          <InboxPanel
            headingLevel={2}
            idPrefix="side"
            q={null}
            unreadTotal={inbox.unreadIncomingTotal}
            conversationCount={inbox.conversationCount}
          >
            <ConversationList items={inbox.items} now={pageNow()} currentId={conversation.id} />
          </InboxPanel>
        </div>
      )}
      <article className={styles.chatPane}>
        <header className={styles.chatHeader}>
          <Link
            href={routes.messages}
            className={cx(iconButtonClassName("ghost", "sm"), styles.backLink)}
          >
            <ArrowRight size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
            <span className="visually-hidden">{t("conversations.conversation.back")}</span>
          </Link>
          <Avatar
            name={conversation.other_party.display_name}
            image={conversation.other_party.avatar}
            size="sm"
            decorative
          />
          {/* Owner review of task wa (items 1 to 3): one line on a phone: back, picture, the name
              with one small line under it, WhatsApp, and the ⋮ menu. */}
          <div className={styles.chatTitleBlock}>
            <h1 className={styles.chatTitle}>
              <span className={styles.chatWith}>{t("conversations.conversation.with")} </span>
              {conversation.other_party_available ? (
                <Link
                  className={styles.chatName}
                  href={routes.profile(conversation.other_party.id)}
                >
                  <SafeText
                    text={conversation.other_party.display_name}
                    newTabLabel={t("ui.newTab")}
                    links={false}
                  />
                </Link>
              ) : (
                <SafeText
                  text={conversation.other_party.display_name}
                  newTabLabel={t("ui.newTab")}
                  links={false}
                />
              )}
            </h1>
            {subLine !== null && (
              <p className={styles.chatSub} data-chat-sub="">
                {subLine}
              </p>
            )}
          </div>
          {/* DEC105 f: the seller's WhatsApp, for the buyer, beside the seller's name. */}
          {whatsapp === "available" && <WhatsAppButton conversationId={conversation.id} />}
          {/* Owner review of task wa (item 2): the block and the other conversations in ⋮. */}
          <ConversationMenu
            otherId={conversation.other_party.id}
            blockedByMe={conversation.blocked_by_me}
            otherChats={otherConversations}
            conversationId={conversation.id}
          />
        </header>
        {!conversation.other_party_available && !conversation.other_party_deleted && (
          <InfoStrip>
            <strong>{t("conversations.context.unavailable")}</strong>
            {t("ui.dot")}
            {t("conversations.conversation.partyUnavailable")}
          </InfoStrip>
        )}
        <ContextCard context={conversation.context} />
        <MessageThread
          conversationId={conversation.id}
          meId={auth.identity.userId}
          otherName={conversation.other_party.display_name}
          initialMessages={messages.items}
          lastSeq={messages.lastSeq}
          myLastReadSeq={messages.myLastReadSeq}
          hasOlder={messages.hasMore}
          canMessage={conversation.capabilities.can_message}
          // DEC119: a deleted account's reason is said once, in place of the message box.
          disabledReason={
            conversation.other_party_deleted
              ? "party_deleted"
              : (conversation.capabilities.disabled_reasons.message ?? null)
          }
          role={conversation.role}
          contextType={conversation.context.type}
          referenceMinor={referenceMinor}
          offerReason={
            conversation.capabilities.can_offer
              ? null
              : (conversation.capabilities.disabled_reasons.offer ?? null)
          }
          dealReason={
            conversation.capabilities.can_create_deal
              ? null
              : (conversation.capabilities.disabled_reasons.deal ?? null)
          }
          closedByOther={closedByOther}
          intro={
            <>
              {conversation.last_seq === 0 && <NewConversation />}
              <SafetyLine />
            </>
          }
        />
      </article>
    </div>
  );
}
