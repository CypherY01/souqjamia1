// /account/reports «بلاغاتي» (task 7.2, plan/task-7.2.md, FR45, API074, DEC110 w, h, section 6.3):
// the member's reports, newest first, each with what was reported as the member saw it, the
// reason, the date and the status in words; a status filter as links (?status=) that work without
// JavaScript; one page read on the server through app.my_reports() (DEC77), with «البلاغات الأقدم»
// as a link to the next page. A list only (DEC110 h: no page per report). A member page; a member
// who cannot write yet sees why. Distinct states: the list, an empty list or filter, a bad link
// and a failed read with a retry; the loading state is the account's loading.tsx.
import type { Metadata } from "next";
import { REPORTER_STATUSES } from "@souq/domain";
import { t } from "@souq/i18n";
import { ReportCard } from "../../../components/reports/ReportCard";
import { cx } from "../../../lib/cx";
import styles from "../../../components/reports/reports.module.css";
import wantedStyles from "../../../components/wanted/wanted.module.css";
import { Alert } from "../../../components/ui/Alert";
import { LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { loadMyReportsPage } from "../../../lib/reports/pages";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("reports.mine.title") };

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
  return query === "" ? routes.account.reports : `${routes.account.reports}?${query}`;
}

export default async function MyReportsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const auth = await requireMemberPage(routes.account.reports);
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={styles.page}>
        <h1>{t("reports.mine.title")}</h1>
        <Alert variant="warning" title={t(`wanted.blocked.${denial}.title`)}>
          <p>
            {denial === "TERMS_NOT_ACKNOWLEDGED"
              ? t("wanted.blocked.TERMS_NOT_ACKNOWLEDGED.body")
              : t("reports.error.account")}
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
  const status = REPORTER_STATUSES.find((value) => value === rawStatus) ?? null;
  const params = new URLSearchParams();
  if (rawStatus !== null && rawStatus !== "") params.set("status", rawStatus);
  const cursor = first(raw, "cursor");
  if (cursor !== null && cursor !== "") params.set("cursor", cursor);
  const result = await loadMyReportsPage(auth, params);

  return (
    <div className={styles.page}>
      <h1>{t("reports.mine.title")}</h1>
      <p className={styles.muted}>{t("reports.mine.intro")}</p>
      <nav aria-label={t("reports.mine.filter.label")}>
        <ul className={styles.filters}>
          <li>
            <a
              className={cx(wantedStyles.tab, styles.filter)}
              href={hrefOf(null)}
              aria-current={status === null ? "page" : undefined}
            >
              {t("reports.mine.filter.all")}
            </a>
          </li>
          {REPORTER_STATUSES.map((value) => (
            <li key={value}>
              <a
                className={cx(wantedStyles.tab, styles.filter)}
                href={hrefOf(value)}
                aria-current={value === status ? "page" : undefined}
              >
                {t(`reports.mine.status.${value}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label={t("reports.mine.title")}>
        {result.kind === "ok" &&
          (result.page.items.length === 0 ? (
            <EmptyState
              title={
                status !== null ? t("reports.mine.emptyFiltered") : t("reports.mine.emptyTitle")
              }
              body={status !== null ? undefined : t("reports.mine.emptyBody")}
            />
          ) : (
            <>
              <ul className={styles.list} data-report-list="">
                {result.page.items.map((item) => (
                  <ReportCard key={item.id} report={item} />
                ))}
              </ul>
              {result.page.nextCursor !== null && (
                <p>
                  <LinkButton href={hrefOf(status, result.page.nextCursor)} variant="ghost">
                    {t("reports.mine.more")}
                  </LinkButton>
                </p>
              )}
            </>
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("reports.mine.errorTitle")}
            body={t("reports.mine.invalid")}
            action={
              <LinkButton href={routes.account.reports} variant="secondary">
                {t("reports.mine.fromStart")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("reports.mine.errorTitle")}
            body={t("reports.mine.errorBody")}
            action={
              <LinkButton href={hrefOf(status)} variant="secondary">
                {t("reports.mine.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
