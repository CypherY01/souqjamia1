// /messages/{id} «محادثة» (task 5.1, plan/screens.md, FR28, FR32, DEC11, DEC89, API053): the other
// party (avatar, name, college; DEC89: while their profile is hidden, the name only, without a
// link, and why they cannot be written to), the context card with its snapshot and the status of
// now, then the new-conversation state (FR32). The messages and their writing box come with task
// 5.2. A member page (the guard as /messages). A conversation the reader is not a party of, an
// unknown or malformed id are the same «غير متاحة» state (TC12: nothing is disclosed); a failed
// read has a retry; the loading state is loading.tsx.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { ContextCard } from "../../../components/conversations/ContextCard";
import { NewConversation } from "../../../components/conversations/NewConversation";
import { MemberSummary } from "../../../components/profile/MemberSummary";
import { Alert } from "../../../components/ui/Alert";
import { LinkButton } from "../../../components/ui/Button";
import { ErrorState } from "../../../components/ui/States";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { loadConversationPage } from "../../../lib/conversations/pages";
import { routes } from "../../../lib/routes";
import page from "../../account/listings/page.module.css";
import styles from "../../../components/conversations/conversations.module.css";

export const dynamic = "force-dynamic";

// The title never carries the other party's name or the context (shared screens, history).
export const metadata: Metadata = { title: t("conversations.inbox.title") };

type Props = { params: Promise<{ id: string }> };

export default async function ConversationPage({ params }: Props) {
  const { id } = await params;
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

  const result = await loadConversationPage(auth, id);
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

  const { conversation } = result;
  return (
    <div className={page.page}>
      {back}
      <article className={styles.conversation}>
        <header className={styles.header}>
          <h1>{t("conversations.conversation.with")}</h1>
          <MemberSummary
            member={conversation.other_party}
            showRating={false}
            linked={conversation.other_party_available}
          />
          {!conversation.other_party_available && (
            <Alert variant="info" title={t("conversations.context.unavailable")}>
              <p>{t("conversations.conversation.partyUnavailable")}</p>
            </Alert>
          )}
        </header>
        <ContextCard context={conversation.context} />
        {conversation.last_seq === 0 && <NewConversation />}
      </article>
    </div>
  );
}
