// /messages «الرسائل» (task 5.1, plan/screens.md, FR30, DEC89, API052): the member's inbox read on
// the server through app.my_conversations() (DEC77), latest activity first, with the two counts
// apart (FR30: conversations, and incoming unread messages). The search is a GET form that works
// without JavaScript (owner item e: the title and the other party's name, never the messages).
// A member page: a guest goes to the login page and comes back, a restricted account or one
// awaiting deletion to /restricted; a member who cannot write yet sees why. Distinct states:
// the list, an empty inbox, a search without results, a bad link (cursor), and a failed read
// with a retry; the loading state is loading.tsx. On wide screens a panel beside the list says
// «اختر محادثة».
import type { Metadata } from "next";
import { formatNumber, t } from "@souq/i18n";
import { ConversationList } from "../../components/conversations/ConversationList";
import { Alert } from "../../components/ui/Alert";
import { Button, LinkButton } from "../../components/ui/Button";
import { EmptyState, ErrorState } from "../../components/ui/States";
import { memberDenial } from "../../lib/auth/guards";
import { requireMemberPage } from "../../lib/auth/page";
import { loadInboxPage } from "../../lib/conversations/pages";
import { pageNow } from "../../lib/listings/pages";
import { routes } from "../../lib/routes";
import page from "../account/listings/page.module.css";
import styles from "../../components/conversations/conversations.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("conversations.inbox.title") };

type SearchParams = Record<string, string | string[] | undefined>;

function urlParams(raw: SearchParams): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(name, first);
  }
  return params;
}

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const auth = await requireMemberPage(routes.messages);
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

  const params = urlParams(await searchParams);
  const result = await loadInboxPage(auth, params);
  const here = params.size === 0 ? routes.messages : `${routes.messages}?${params.toString()}`;
  const q = result.kind === "ok" ? result.q : null;
  const nextHref = (cursor: string) => {
    const next = new URLSearchParams();
    if (q !== null) next.set("q", q);
    next.set("cursor", cursor);
    return `${routes.messages}?${next.toString()}`;
  };

  return (
    <div className={page.page}>
      <h1>{t("conversations.inbox.title")}</h1>
      <p className={page.intro}>{t("conversations.inbox.intro")}</p>
      <div className={styles.layout}>
        <section aria-labelledby="inbox-list-title">
          <h2 id="inbox-list-title" className="visually-hidden">
            {t("conversations.inbox.listTitle")}
          </h2>
          {result.kind === "ok" && (
            <ul className={styles.counts}>
              <li>
                {t("conversations.inbox.conversationCount", {
                  count: formatNumber(result.page.conversationCount),
                })}
              </li>
              <li>
                {t("conversations.inbox.unreadTotal", {
                  count: formatNumber(result.page.unreadIncomingTotal),
                })}
              </li>
            </ul>
          )}
          <form role="search" action={routes.messages} method="get" className={styles.search}>
            <div className={styles.searchField}>
              <label htmlFor="inbox-q">{t("conversations.inbox.searchLabel")}</label>
              <input
                id="inbox-q"
                name="q"
                type="search"
                defaultValue={q ?? ""}
                maxLength={400}
                aria-describedby="inbox-q-hint"
              />
              <span id="inbox-q-hint" className={styles.muted}>
                {t("conversations.inbox.searchHint")}
              </span>
            </div>
            <Button type="submit" variant="secondary">
              {t("conversations.inbox.searchSubmit")}
            </Button>
          </form>

          {result.kind === "ok" &&
            (result.page.items.length > 0 ? (
              <>
                <ConversationList items={result.page.items} now={pageNow()} />
                {result.page.nextCursor !== null && (
                  <p className={styles.more}>
                    <LinkButton href={nextHref(result.page.nextCursor)} variant="secondary">
                      {t("conversations.inbox.more")}
                    </LinkButton>
                  </p>
                )}
              </>
            ) : result.q !== null ? (
              <EmptyState
                title={t("conversations.inbox.noResultsTitle")}
                body={t("conversations.inbox.noResultsBody")}
                action={
                  <LinkButton href={routes.messages} variant="secondary">
                    {t("conversations.inbox.clearSearch")}
                  </LinkButton>
                }
              />
            ) : (
              <EmptyState
                title={t("conversations.inbox.emptyTitle")}
                body={t("conversations.inbox.emptyBody")}
                action={
                  <LinkButton href={routes.market}>{t("conversations.inbox.browse")}</LinkButton>
                }
              />
            ))}
          {result.kind === "invalid" && (
            <ErrorState
              title={t("conversations.inbox.errorTitle")}
              body={t("conversations.inbox.invalid")}
              action={
                <LinkButton href={routes.messages} variant="secondary">
                  {t("conversations.inbox.fromStart")}
                </LinkButton>
              }
            />
          )}
          {result.kind === "failed" && (
            <ErrorState
              title={t("conversations.inbox.errorTitle")}
              body={t("conversations.inbox.errorBody")}
              action={
                <LinkButton href={here} variant="secondary">
                  {t("conversations.inbox.retry")}
                </LinkButton>
              }
            />
          )}
        </section>
        <aside className={styles.pick} aria-labelledby="inbox-pick-title">
          <h2 id="inbox-pick-title">{t("conversations.inbox.pickTitle")}</h2>
          <p>{t("conversations.inbox.pickBody")}</p>
        </aside>
      </div>
    </div>
  );
}
