// Task 7.2 (FR45, DEC110 w, section 6.3): one card of «بلاغاتي»: what was reported, as the reporter
// saw it at submission (target_label, member text as plain text, no link to the target), the
// reason, when it was sent, and the status in words (never by color alone): «تم الاستلام»,
// «قيد المراجعة», or «مغلق» with its outcome. No "use client": the server renders it.
import { reportBadge } from "@souq/domain";
import { formatDateTime, t } from "@souq/i18n";
import type { MyReport } from "../../lib/reports/reports";
import { SafeText } from "../text/SafeText";
import { Badge } from "../ui/Badge";
import styles from "./reports.module.css";

/** DEC110 w: «إعلان: …», «محادثة مع …», «تقييم من عضو سابق»… */
export function reportTargetText(report: Pick<MyReport, "target_type" | "target_label">): string {
  if (report.target_label === null) {
    return report.target_type === "review"
      ? t("reports.label.reviewFormer")
      : t(`reports.dialog.title.${report.target_type}`);
  }
  return t(`reports.label.${report.target_type}`, { label: report.target_label });
}

export function ReportCard({ report }: { report: MyReport }) {
  const badge = reportBadge(report.status, report.outcome);
  return (
    <li className={styles.card} data-report-status={badge}>
      <div className={styles.cardHead}>
        <p className={styles.cardTitle}>
          <SafeText text={reportTargetText(report)} newTabLabel={t("ui.newTab")} links={false} />
        </p>
        <Badge variant="neutral">{t(`reports.mine.status.${badge}`)}</Badge>
      </div>
      <p>{t("reports.mine.reason", { reason: t(`reports.reason.${report.reason}.label`) })}</p>
      <p className={styles.muted}>
        {t("reports.mine.sentAt", { date: formatDateTime(report.created_at) })}
        {report.closed_at !== null && (
          <>
            <br />
            {t("reports.mine.closedAt", { date: formatDateTime(report.closed_at) })}
          </>
        )}
      </p>
    </li>
  );
}
