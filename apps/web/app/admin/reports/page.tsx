// /admin/reports «البلاغات» (task 7.3, FR54, FR67, API083, DEC112 d and l, owner edit 2): the queue
// of the session's staff member, read on the server through app.admin_reports() (DEC77) in a live
// admin session. The open cases oldest first by default; filters as links (?status=, ?assigned=)
// that work without JavaScript; «البلاغات الأقدم» as a link to the next page. The owner sees one
// line «قضايا تحتاج مراجعاً آخر: N», without detail. Distinct states: the list, an empty queue or
// filter, a bad link and a failed read with a retry; the panel's gate when the session ends.
import type { Metadata } from "next";
import { ADMIN_REPORT_ASSIGNED, ADMIN_REPORT_STATUSES } from "@souq/domain";
import { t } from "@souq/i18n";
import { QueueList } from "../../../components/admin/reports/QueueList";
import styles from "../../../components/admin/reports/reports.module.css";
import reportStyles from "../../../components/reports/reports.module.css";
import wantedStyles from "../../../components/wanted/wanted.module.css";
import { LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import { adminMetadata, requireStaffPage } from "../../../lib/admin/pages";
import { loadAdminQueue } from "../../../lib/admin/report-pages";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.cases.title");
}

type SearchParams = Record<string, string | string[] | undefined>;

function first(raw: SearchParams, name: string): string | null {
  const value = raw[name];
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

function hrefOf(status: string | null, assigned: string, cursor: string | null = null): string {
  const params = new URLSearchParams();
  if (status !== null) params.set("status", status);
  if (assigned !== "any") params.set("assigned", assigned);
  if (cursor !== null) params.set("cursor", cursor);
  const query = params.toString();
  return query === "" ? routes.admin.reports : `${routes.admin.reports}?${query}`;
}

export default async function AdminReportsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const state = await requireStaffPage(routes.admin.reports);
  if (state.kind !== "live") return null;
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const name of ["status", "assigned", "cursor"]) {
    const value = first(raw, name);
    if (value !== null && value !== "") params.set(name, value);
  }
  const status = ADMIN_REPORT_STATUSES.find((value) => value === params.get("status")) ?? null;
  const assigned = ADMIN_REPORT_ASSIGNED.find((value) => value === params.get("assigned")) ?? "any";
  const result = await loadAdminQueue(state.auth, params);
  const filtered = status !== null || assigned !== "any";
  const statusFilters = [null, ...ADMIN_REPORT_STATUSES] as const;

  return (
    <div className={styles.page}>
      <h1>{t("admin.cases.title")}</h1>
      {result.kind === "ok" && (
        <div className={styles.lines}>
          <p data-open-count={result.counts.open}>
            {t("admin.cases.openCount", { count: String(result.counts.open) })}
          </p>
        </div>
      )}
      {result.kind === "ok" &&
        result.counts.needsReviewer !== null &&
        result.counts.needsReviewer > 0 && (
          <p className={styles.needs} data-needs-reviewer={result.counts.needsReviewer}>
            <strong>
              {t("admin.cases.needsReviewer", { count: String(result.counts.needsReviewer) })}
            </strong>{" "}
            {t("admin.cases.needsReviewerHint")}
          </p>
        )}
      <nav aria-label={t("admin.cases.filter.statusLabel")} className={styles.filterGroup}>
        <p className={styles.filterLabel} aria-hidden="true">
          {t("admin.cases.filter.statusLabel")}
        </p>
        <ul className={reportStyles.filters}>
          {statusFilters.map((value) => (
            <li key={value ?? "open"}>
              <a
                className={cx(wantedStyles.tab, reportStyles.filter)}
                href={hrefOf(value, assigned)}
                aria-current={value === status ? "page" : undefined}
              >
                {t(`admin.cases.filter.${value ?? "open"}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label={t("admin.cases.filter.assignedLabel")} className={styles.filterGroup}>
        <p className={styles.filterLabel} aria-hidden="true">
          {t("admin.cases.filter.assignedLabel")}
        </p>
        <ul className={reportStyles.filters}>
          {ADMIN_REPORT_ASSIGNED.map((value) => (
            <li key={value}>
              <a
                className={cx(wantedStyles.tab, reportStyles.filter)}
                href={hrefOf(status, value)}
                aria-current={value === assigned ? "page" : undefined}
              >
                {t(`admin.cases.filter.${value}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label={t("admin.cases.title")}>
        {result.kind === "ok" &&
          (result.page.items.length === 0 ? (
            <EmptyState
              title={filtered ? t("admin.cases.emptyFiltered") : t("admin.cases.emptyTitle")}
              body={filtered ? undefined : t("admin.cases.emptyBody")}
            />
          ) : (
            <>
              <QueueList
                items={result.page.items}
                now={new Date()}
                closed={status === "actioned" || status === "dismissed"}
              />
              {result.page.nextCursor !== null && (
                <p>
                  <LinkButton
                    href={hrefOf(status, assigned, result.page.nextCursor)}
                    variant="ghost"
                  >
                    {status === "actioned" || status === "dismissed"
                      ? t("admin.cases.closedMore")
                      : t("admin.cases.more")}
                  </LinkButton>
                </p>
              )}
            </>
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("admin.cases.errorTitle")}
            body={t("admin.cases.invalid")}
            action={
              <LinkButton href={routes.admin.reports} variant="secondary">
                {t("admin.cases.fromStart")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("admin.cases.errorTitle")}
            body={t("admin.cases.errorBody")}
            action={
              <LinkButton href={hrefOf(status, assigned)} variant="secondary">
                {t("admin.cases.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
