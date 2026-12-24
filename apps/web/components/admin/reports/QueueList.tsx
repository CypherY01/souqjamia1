// /admin/reports (task 7.3, DEC112 l): the queue's cases. A card per case at 360 and 768, a row
// with columns from 1440 (the same markup: a list of links, never an interactive table). Each case
// is one link to its page: the type and what the reporter saw (plain text), the status in words on
// its own line, the reason, the age, the open reports on the target, the reviewer. No "use client".
import { formatDateTime, formatRelative, t } from "@souq/i18n";
import type { AdminReportSummary } from "../../../lib/admin/reports";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { Badge } from "../../ui/Badge";
import { RelativeDate } from "../../ui/Display";
import { caseTargetText } from "./labels";
import styles from "./reports.module.css";

export function QueueList({ items, now }: { items: AdminReportSummary[]; now: Date }) {
  return (
    <div className={styles.queue}>
      <div className={styles.queueHead} aria-hidden="true">
        <span>{t("admin.cases.columns.target")}</span>
        <span>{t("admin.cases.columns.reason")}</span>
        <span>{t("admin.cases.columns.count")}</span>
        <span>{t("admin.cases.columns.age")}</span>
        <span>{t("admin.cases.columns.assigned")}</span>
        <span>{t("admin.cases.columns.status")}</span>
      </div>
      <ul className={styles.queueList} data-admin-report-list="">
        {items.map((item) => (
          <li key={item.id}>
            <a
              className={styles.caseLink}
              href={routes.admin.report(item.id)}
              data-admin-report={item.id}
            >
              <span className={styles.caseTarget}>
                <SafeText
                  text={caseTargetText(item.target_type, item.target_label)}
                  newTabLabel={t("ui.newTab")}
                  links={false}
                />
              </span>
              {/* The full words for a card and for screen readers; the bare value under the
                  1440 column heads (hidden from screen readers, the words say it). */}
              <span className={styles.caseReason}>
                <span className={styles.spoken}>
                  {t("admin.cases.reason", { reason: t(`reports.reason.${item.reason}.label`) })}
                </span>
                <span className={styles.columnValue} aria-hidden="true">
                  {t(`reports.reason.${item.reason}.label`)}
                </span>
              </span>
              {/* A closed case: no count (nothing open is left), and the age is since its closing. */}
              <span className={styles.caseCount}>
                {item.closed_at === null && (
                  <>
                    <span className={styles.spoken}>
                      {t("admin.cases.onTarget", { count: String(item.open_on_target) })}
                    </span>
                    <span className={styles.columnValue} aria-hidden="true">
                      <bdi>{item.open_on_target}</bdi>
                    </span>
                  </>
                )}
              </span>
              <span className={styles.caseAge}>
                {item.closed_at === null ? (
                  <RelativeDate value={item.created_at} now={now} />
                ) : (
                  <time dateTime={item.closed_at} title={formatDateTime(item.closed_at)}>
                    {t("admin.cases.closedAgo", { when: formatRelative(item.closed_at, now) })}
                  </time>
                )}
              </span>
              <span className={styles.caseAssigned}>
                {item.assigned_to === null
                  ? t("admin.cases.unassigned")
                  : t("admin.cases.assignedTo", {
                      name: item.assigned_name ?? t("admin.cases.noName"),
                    })}
              </span>
              <span className={styles.caseStatus}>
                <Badge variant="neutral">{t(`admin.cases.status.${item.status}`)}</Badge>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
