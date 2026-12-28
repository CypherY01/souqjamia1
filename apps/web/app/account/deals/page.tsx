// /account/deals «صفقاتي» (task 6.1, plan/screens.md, FR66, API067, DEC106 h): the member's deals as
// seller and buyer, newest first, in the state of now (DEC106 g), with a status filter as links
// (?status=) that work without JavaScript; one page read on the server through app.my_deals()
// (DEC77), with «الصفقات الأقدم» as a link to the next page. Each row: the context, the other
// party, the reader's role, the state in words (with «تنتظر تأكيدك» for the buyer of a pending
// deal), the date, and the conversation's link, where the deal is confirmed or cancelled; task
// 6.2 adds the review's state and «قيّم البيعة» or «تفاصيل البيعة» (/account/deals/{id}). A member page; a member who cannot write yet sees
// why. Distinct states: the list, an empty list or filter, a bad link and a failed read with a
// retry; the loading state is the account's loading.tsx.
import type { Metadata } from "next";
import { DEAL_LIST_FILTERS, dealBadge } from "@souq/domain";
import { formatDateTime, t } from "@souq/i18n";
import { SafeText } from "../../../components/text/SafeText";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import offerStyles from "../../../components/conversations/offers.module.css";
import styles from "../../../components/wanted/wanted.module.css";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { loadMyDealsPage } from "../../../lib/deals/pages";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("deals.mine.title") };

type SearchParams = Record<string, string | string[] | undefined>;

function first(raw: SearchParams, name: string): string | null {
  const value = raw[name];
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

function hrefOf(status: string | null, cursor: string | null = null): string {
  const params = new URLSearchParams();
  if (status !== null) params.set("status", status);
  if (cursor !== null) params.set("cursor", cursor);
  const query = params.toString();
  return query === "" ? routes.account.deals : `${routes.account.deals}?${query}`;
}

export default async function MyDealsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const auth = await requireMemberPage(routes.account.deals);
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={styles.narrow}>
        <h1>{t("deals.mine.title")}</h1>
        <Alert variant="warning" title={t(`wanted.blocked.${denial}.title`)}>
          <p>
            {denial === "TERMS_NOT_ACKNOWLEDGED"
              ? t("wanted.blocked.TERMS_NOT_ACKNOWLEDGED.body")
              : t("deals.error.account")}
          </p>
        </Alert>
        <p>
          <LinkButton href={routes.account.home}>{t("wanted.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const raw = await searchParams;
  const rawStatus = first(raw, "status");
  const status = DEAL_LIST_FILTERS.find((value) => value === rawStatus) ?? null;
  const params = new URLSearchParams();
  if (rawStatus !== null && rawStatus !== "") params.set("status", rawStatus);
  const cursor = first(raw, "cursor");
  if (cursor !== null && cursor !== "") params.set("cursor", cursor);
  const result = await loadMyDealsPage(auth, params);
  const newTab = t("ui.newTab");

  return (
    <div className={styles.narrow}>
      <h1>{t("deals.mine.title")}</h1>
      <nav aria-label={t("deals.mine.filter.label")}>
        <ul className={styles.tabs}>
          <li>
            <a
              className={styles.tab}
              href={hrefOf(null)}
              aria-current={status === null ? "page" : undefined}
            >
              {t("deals.mine.filter.all")}
            </a>
          </li>
          {/* DEC107 b: four filters, «منتهية» the deals cancelled with timeout. */}
          {DEAL_LIST_FILTERS.map((value) => (
            <li key={value}>
              <a
                className={styles.tab}
                href={hrefOf(value)}
                aria-current={value === status ? "page" : undefined}
              >
                {t(`deals.card.status.${value}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label={t("deals.mine.title")}>
        {result.kind === "ok" &&
          (result.page.items.length === 0 ? (
            <EmptyState
              title={status !== null ? t("deals.mine.emptyFiltered") : t("deals.mine.emptyTitle")}
              body={t("deals.mine.emptyBody")}
              action={
                <LinkButton href={routes.market} variant="secondary">
                  {t("deals.mine.browse")}
                </LinkButton>
              }
            />
          ) : (
            <>
              <ul className={offerStyles.list}>
                {result.page.items.map((item) => (
                  <li
                    key={item.id}
                    className={offerStyles.card}
                    data-deal-status={dealBadge(item.status, item.cancel_reason)}
                  >
                    <div className={offerStyles.head}>
                      <p className={offerStyles.title}>
                        <SafeText text={item.context.title} newTabLabel={newTab} links={false} />
                      </p>
                      <Badge variant="neutral">
                        {t(`deals.card.status.${dealBadge(item.status, item.cancel_reason)}`)}
                      </Badge>
                    </div>
                    <p className={offerStyles.muted}>
                      {item.role === "seller" ? t("deals.mine.asSeller") : t("deals.mine.asBuyer")}
                      {t("ui.dot")}
                      <SafeText
                        text={t("deals.mine.with", { name: item.other_party.display_name })}
                        newTabLabel={newTab}
                        links={false}
                      />
                    </p>
                    {item.capabilities.can_confirm && (
                      <p>
                        <strong>{t("deals.mine.waiting")}</strong>
                      </p>
                    )}
                    {/* Owner review of 6.2 (item 1): both times, each with its label. */}
                    <p className={offerStyles.muted}>
                      {t("deals.mine.recordedAt", { date: formatDateTime(item.created_at) })}
                      {item.completed_at !== null && (
                        <>
                          <br />
                          {t("deals.mine.confirmedAt", { date: formatDateTime(item.completed_at) })}
                        </>
                      )}
                    </p>
                    {item.status === "cancelled" && item.cancel_reason !== null && (
                      <p>{t(`deals.card.cancelReason.${item.cancel_reason}`)}</p>
                    )}
                    {/* Task 6.2 (FR47, DEC108): the review's state and the deal page. */}
                    {item.reviewed_by_me && <p>{t("reviews.card.reviewed")}</p>}
                    {item.review_received && !item.reviewed_by_me && (
                      <p>{t("reviews.card.received")}</p>
                    )}
                    {item.status === "completed" && (
                      <p>
                        <LinkButton
                          href={routes.account.deal(item.id)}
                          variant={item.capabilities.can_review ? "primary" : "secondary"}
                          aria-label={
                            item.capabilities.can_review
                              ? t("reviews.card.reviewOf", { title: item.context.title })
                              : t("reviews.card.detailsOf", { title: item.context.title })
                          }
                        >
                          {item.capabilities.can_review
                            ? t("reviews.card.review")
                            : t("reviews.card.details")}
                        </LinkButton>
                      </p>
                    )}
                    {/* DEC119 d: no link once the conversation's own 365 days have passed. */}
                    {item.conversation_available && (
                      <p>
                        <LinkButton
                          href={routes.conversation(item.conversation_id)}
                          variant="secondary"
                          aria-label={t("deals.mine.openOf", { title: item.context.title })}
                        >
                          {t("deals.mine.open")}
                        </LinkButton>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              {result.page.nextCursor !== null && (
                <p>
                  <LinkButton href={hrefOf(status, result.page.nextCursor)} variant="ghost">
                    {t("deals.mine.more")}
                  </LinkButton>
                </p>
              )}
            </>
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("deals.mine.errorTitle")}
            body={t("deals.mine.invalid")}
            action={
              <LinkButton href={routes.account.deals} variant="secondary">
                {t("deals.mine.fromStart")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("deals.mine.errorTitle")}
            body={t("deals.mine.errorBody")}
            action={
              <LinkButton href={hrefOf(status)} variant="secondary">
                {t("deals.mine.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
