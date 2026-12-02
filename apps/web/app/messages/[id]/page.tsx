// /messages/{id} «محادثة» (task 5.1, plan/screens.md, FR28, FR32, DEC11, DEC89, API053): the other
// party (avatar, name, college; DEC89: while their profile is hidden, the name only, without a
// link, and why they cannot be written to), the context card with its snapshot and the status of
// now, then the new-conversation state (FR32). Task 5.2 (FR31, FR64, DEC90): the messages (the
// latest 50, or those before ?before=) and the writing box (MessageThread, which shows the messages
// without JavaScript too), and on wide screens the inbox beside it. A member page (the guard as
// /messages). A conversation the reader is not a party of, an unknown or malformed id are the
// same «غير متاحة» state (TC12: nothing is disclosed); a failed read has a retry; the loading
// state is loading.tsx.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { BlockControl } from "../../../components/conversations/BlockControl";
import { ContextCard } from "../../../components/conversations/ContextCard";
import { ConversationList } from "../../../components/conversations/ConversationList";
import { MessageThread } from "../../../components/conversations/MessageThread";
import { NewConversation } from "../../../components/conversations/NewConversation";
import { MemberSummary } from "../../../components/profile/MemberSummary";
import { Alert } from "../../../components/ui/Alert";
import { LinkButton } from "../../../components/ui/Button";
import { ErrorState } from "../../../components/ui/States";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { loadCatalog } from "../../../lib/catalog";
import { loadConversationPage } from "../../../lib/conversations/pages";
import { appDb } from "../../../lib/db/app-client";
import { traceIdOf } from "../../../lib/http/trace";
import { headers } from "next/headers";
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

  const { conversation, messages, inbox, referenceMinor } = result;
  // Task 5.6 (DEC94 a): the active meeting points for the proposal dialog (the list may be empty).
  const catalog = await loadCatalog(appDb(), traceIdOf(await headers()));
  return (
    <div className={page.page}>
      {back}
      <div className={styles.conversationLayout}>
        {inbox !== null && inbox.items.length > 0 && (
          <aside className={styles.side} aria-labelledby="side-list-title">
            <h2 id="side-list-title">{t("conversations.inbox.otherConversations")}</h2>
            <ConversationList items={inbox.items} now={pageNow()} currentId={conversation.id} />
          </aside>
        )}
        <article className={styles.conversation}>
          <header className={styles.header}>
            <h1>{t("conversations.conversation.with")}</h1>
            <MemberSummary
              member={conversation.other_party}
              showRating={false}
              linked={conversation.other_party_available}
            />
            {/* Task 5.7 (DEC95 a, b): the block and its removal, from the conversation only. */}
            <BlockControl
              otherId={conversation.other_party.id}
              blockedByMe={conversation.blocked_by_me}
            />
            {!conversation.other_party_available && (
              <Alert variant="info" title={t("conversations.context.unavailable")}>
                <p>{t("conversations.conversation.partyUnavailable")}</p>
              </Alert>
            )}
          </header>
          <ContextCard context={conversation.context} />
          {conversation.last_seq === 0 && <NewConversation />}
          <MessageThread
            conversationId={conversation.id}
            meId={auth.identity.userId}
            otherName={conversation.other_party.display_name}
            initialMessages={messages.items}
            lastSeq={messages.lastSeq}
            myLastReadSeq={messages.myLastReadSeq}
            hasOlder={messages.hasMore}
            canMessage={conversation.capabilities.can_message}
            disabledReason={conversation.capabilities.disabled_reasons.message ?? null}
            role={conversation.role}
            contextType={conversation.context.type}
            referenceMinor={referenceMinor}
            offerReason={
              conversation.capabilities.can_offer
                ? null
                : (conversation.capabilities.disabled_reasons.offer ?? null)
            }
            points={catalog.meeting_points}
            meetupReason={
              conversation.capabilities.can_propose_meetup
                ? null
                : (conversation.capabilities.disabled_reasons.meetup ?? null)
            }
            now={pageNow().toISOString()}
          />
        </article>
      </div>
    </div>
  );
}
