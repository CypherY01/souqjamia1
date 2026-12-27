// /admin/reports (task 7.3, DEC112 l): the queue's cases. A card per case at 360 and 768 in three
// lines (owner review of 7.3): the title; the status badge with the age; «السبب · بلاغات: N · المسند
// إليه: …» (the count only above 1). From 1440 the same markup is a row with columns (the line
// wrappers are display: contents): the bare values under the column heads, their words kept for
// screen readers. The closed queue has no count column and its time is the closing. A list of
// links, never an interactive table. No "use client".
import { formatDateTime, formatRelative, t } from "@souq/i18n";
import type { AdminReportSummary } from "../../../lib/admin/reports";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { RelativeDate } from "../../ui/Display";
import { CaseStatusBadge } from "./CaseStatusBadge";
import { caseTargetText } from "./labels";
import styles from "./reports.module.css";

export function QueueList({
  items,
  now,
  closed = false,
  assignment = true,
}: {
  items: AdminReportSummary[];
  now: Date;
  /** The closed queue (actioned or dismissed): no count column, the time is the closing. */
  closed?: boolean;
  /** DEC117 m: false while no moderator is active: nobody else to assign to, so no column. */
  assignment?: boolean;
}) {
  return (
    <div
      className={cx(styles.queue, closed && styles.queueClosed, !assignment && styles.queueAlone)}
    >
      <div className={styles.queueHead} aria-hidden="true">
        <span className={styles.areaTarget}>{t("admin.cases.columns.target")}</span>
        <span className={styles.areaReason}>{t("admin.cases.columns.reason")}</span>
        {!closed && <span className={styles.areaCount}>{t("admin.cases.columns.count")}</span>}
        <span className={styles.areaTime}>
          {closed ? t("admin.cases.columns.closed") : t("admin.cases.columns.age")}
        </span>
        {assignment && (
          <span className={styles.areaAssigned}>{t("admin.cases.columns.assigned")}</span>
        )}
        <span className={styles.areaStatus}>{t("admin.cases.columns.status")}</span>
      </div>
      <ul className={styles.queueList} data-admin-report-list="">
        {items.map((item) => (
          <li key={item.id}>
            <a
              className={styles.caseLink}
              href={routes.admin.report(item.id)}
              data-admin-report={item.id}
            >
              <span className={cx(styles.caseTarget, styles.areaTarget)}>
                <SafeText
                  text={caseTargetText(item.target_type, item.target_label)}
                  newTabLabel={t("ui.newTab")}
                  links={false}
                />
              </span>
              <span className={styles.caseMeta}>
                <span className={styles.areaStatus}>
                  <CaseStatusBadge status={item.status} />
                </span>
                <span className={cx(styles.caseTime, styles.areaTime)}>
                  {item.closed_at === null ? (
                    <RelativeDate value={item.created_at} now={now} />
                  ) : (
                    <time dateTime={item.closed_at} title={formatDateTime(item.closed_at)}>
                      <span className={styles.wideHidden}>{t("admin.cases.closedLabel")} </span>
                      {formatRelative(item.closed_at, now)}
                    </time>
                  )}
                </span>
              </span>
              <span className={styles.caseDetails}>
                <span className={styles.areaReason}>
                  <span className={styles.srOnly}>{t("admin.cases.reasonLabel")} </span>
                  {t(`reports.reason.${item.reason}.label`)}
                </span>
                {!closed && item.closed_at === null && (
                  <span
                    className={cx(
                      styles.areaCount,
                      item.open_on_target <= 1 && styles.narrowHidden,
                    )}
                  >
                    <span className={styles.sep} aria-hidden="true">
                      {t("admin.cases.separator")}
                    </span>
                    <span className={styles.wideHidden}>{t("admin.cases.countLabel")} </span>
                    <bdi>{item.open_on_target}</bdi>
                  </span>
                )}
                {assignment && (
                  <span className={cx(styles.caseAssigned, styles.areaAssigned)}>
                    <span className={styles.sep} aria-hidden="true">
                      {t("admin.cases.separator")}
                    </span>
                    {item.assigned_to === null ? (
                      t("admin.cases.unassigned")
                    ) : (
                      <>
                        <span className={styles.srOnly}>{t("admin.cases.assignedLabel")} </span>
                        {item.assigned_name ?? t("admin.cases.noName")}
                      </>
                    )}
                  </span>
                )}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
