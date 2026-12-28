// /account/offers «عروضي» (task 5.5, plan/screens.md, FR34, FR35, API113, DEC93): two tabs as
// links (?role=sent, the default, or received) and a status filter as links (?status=), all
// working without JavaScript; one page read on the server through app.my_offers() (DEC77, the
// state of now: DEC93 a), with «العروض الأقدم» as a link to the next page. Each row: the context,
// the other party, the amount, the state in words, the date, and the conversation's link, where
// the offer is decided. DEC93 g: the intro says the site takes no payment. A member page; a member
// who cannot write yet sees why. Distinct states: the list, an empty tab or filter, a bad link and
// a failed read with a retry; the loading state is the account's loading.tsx.
import type { Metadata } from "next";
import { enums } from "@souq/domain";
import { formatMoney, t } from "@souq/i18n";
import { SafeText } from "../../../components/text/SafeText";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { LinkButton } from "../../../components/ui/Button";
import { DateTimeText } from "../../../components/ui/Display";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import offerStyles from "../../../components/conversations/offers.module.css";
import styles from "../../../components/wanted/wanted.module.css";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { loadMyOffersPage } from "../../../lib/offers/pages";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("offers.mine.title") };

type SearchParams = Record<string, string | string[] | undefined>;

const ROLES = ["sent", "received"] as const;

function first(raw: SearchParams, name: string): string | null {
  const value = raw[name];
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

function hrefOf(role: string, status: string | null, cursor: string | null = null): string {
  const params = new URLSearchParams({ role });
  if (status !== null) params.set("status", status);
  if (cursor !== null) params.set("cursor", cursor);
  return `${routes.account.offers}?${params.toString()}`;
}

export default async function MyOffersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const auth = await requireMemberPage(routes.account.offers);
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={styles.narrow}>
        <h1>{t("offers.mine.title")}</h1>
        <Alert variant="warning" title={t(`wanted.blocked.${denial}.title`)}>
          <p>
            {denial === "TERMS_NOT_ACKNOWLEDGED"
              ? t("wanted.blocked.TERMS_NOT_ACKNOWLEDGED.body")
              : t("offers.error.account")}
          </p>
        </Alert>
        <p>
          <LinkButton href={routes.account.home}>{t("wanted.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const raw = await searchParams;
  const role = first(raw, "role") === "received" ? "received" : "sent";
  const rawStatus = first(raw, "status");
  const status = enums.OfferStatus.find((value) => value === rawStatus) ?? null;
  const params = new URLSearchParams({ role });
  if (rawStatus !== null && rawStatus !== "") params.set("status", rawStatus);
  const cursor = first(raw, "cursor");
  if (cursor !== null && cursor !== "") params.set("cursor", cursor);
  const result = await loadMyOffersPage(auth, params);
  const newTab = t("ui.newTab");

  return (
    <div className={styles.narrow}>
      <h1>{t("offers.mine.title")}</h1>
      <nav aria-label={t("offers.mine.tabs.label")}>
        <ul className={styles.tabs}>
          {ROLES.map((value) => (
            <li key={value}>
              <a
                className={styles.tab}
                href={hrefOf(value, status)}
                aria-current={value === role ? "page" : undefined}
              >
                {t(`offers.mine.tabs.${value}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label={t("offers.mine.filter.label")}>
        <ul className={styles.tabs}>
          <li>
            <a
              className={styles.tab}
              href={hrefOf(role, null)}
              aria-current={status === null ? "page" : undefined}
            >
              {t("offers.mine.filter.all")}
            </a>
          </li>
          {enums.OfferStatus.map((value) => (
            <li key={value}>
              <a
                className={styles.tab}
                href={hrefOf(role, value)}
                aria-current={value === status ? "page" : undefined}
              >
                {t(`offers.card.status.${value}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label={t(`offers.mine.tabs.${role}`)}>
        {result.kind === "ok" &&
          (result.page.items.length === 0 ? (
            <EmptyState
              title={
                status !== null
                  ? t("offers.mine.emptyFiltered")
                  : role === "sent"
                    ? t("offers.mine.emptyTitleSent")
                    : t("offers.mine.emptyTitleReceived")
              }
              body={t("offers.mine.emptyBody")}
              action={
                <LinkButton href={routes.market} variant="secondary">
                  {t("offers.mine.browse")}
                </LinkButton>
              }
            />
          ) : (
            <>
              <ul className={offerStyles.list}>
                {result.page.items.map((item) => (
                  <li key={item.id} className={offerStyles.card} data-offer-status={item.status}>
                    <div className={offerStyles.head}>
                      <p className={offerStyles.title}>
                        <SafeText text={item.context.title} newTabLabel={newTab} links={false} />
                      </p>
                      <Badge variant="neutral">{t(`offers.card.status.${item.status}`)}</Badge>
                    </div>
                    <p className={offerStyles.muted}>
                      <SafeText
                        text={t("offers.mine.with", { name: item.other_party.display_name })}
                        newTabLabel={newTab}
                        links={false}
                      />
                    </p>
                    <p>
                      <span className={offerStyles.muted}>{t("offers.card.amount")}</span>{" "}
                      <span className={offerStyles.amount}>
                        <bdi>{formatMoney(item.amount_minor)}</bdi>
                      </span>
                    </p>
                    <p className={offerStyles.muted}>
                      <DateTimeText value={item.created_at} />
                    </p>
                    {item.status === "cancelled" && item.cancel_reason !== null && (
                      <p>{t(`offers.card.cancelReason.${item.cancel_reason}`)}</p>
                    )}
                    <p>
                      <LinkButton
                        href={routes.conversation(item.conversation_id)}
                        variant="secondary"
                        aria-label={t("offers.mine.openOf", { title: item.context.title })}
                      >
                        {t("offers.mine.open")}
                      </LinkButton>
                    </p>
                  </li>
                ))}
              </ul>
              {result.page.nextCursor !== null && (
                <p>
                  <LinkButton href={hrefOf(role, status, result.page.nextCursor)} variant="ghost">
                    {t("offers.mine.more")}
                  </LinkButton>
                </p>
              )}
            </>
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("offers.mine.errorTitle")}
            body={t("offers.mine.invalid")}
            action={
              <LinkButton href={routes.account.offers} variant="secondary">
                {t("offers.mine.fromStart")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("offers.mine.errorTitle")}
            body={t("offers.mine.errorBody")}
            action={
              <LinkButton href={hrefOf(role, status)} variant="secondary">
                {t("offers.mine.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
