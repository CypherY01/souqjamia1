// Task 7.2 (DEC110): the report components. The small «أبلغ» button, the profile's ⋮ and the
// message's ⋮ (their dialogs send nothing here), the dialog's content in each state (the form
// empty, with errors, a review's four reasons, «وصل بلاغك» with and after «احظر هذا العضو أيضاً», the
// duplicate), and the cards of «بلاغاتي» in the four states.
import { t } from "@souq/i18n";
import { ReportButton } from "../../../components/reports/ReportButton";
import { ReportCard } from "../../../components/reports/ReportCard";
import { ReportMenu } from "../../../components/reports/ReportMenu";
import { ReportPanel } from "../../../components/reports/ReportDialog";
import reportStyles from "../../../components/reports/reports.module.css";
import { Card } from "../../../components/ui/Card";
import type { MyReport } from "../../../lib/reports/reports";
import styles from "./page.module.css";

const TARGET = "00000000-0000-4000-8000-0000000000f1";

const CARDS: MyReport[] = [
  {
    id: "00000000-0000-4000-8000-0000000000f2",
    target_type: "listing",
    target_label: "دراجة هوائية للبيع",
    reason: "fraud",
    status: "received",
    outcome: null,
    created_at: "2026-12-24T09:00:00Z",
    closed_at: null,
  },
  {
    id: "00000000-0000-4000-8000-0000000000f3",
    target_type: "message",
    target_label: "سارة التجريبية",
    reason: "harassment",
    status: "in_review",
    outcome: null,
    created_at: "2026-12-23T18:30:00Z",
    closed_at: null,
  },
  {
    id: "00000000-0000-4000-8000-0000000000f4",
    target_type: "user",
    target_label: "عضو تجريبي",
    reason: "spam",
    status: "closed",
    outcome: "action_taken",
    created_at: "2026-12-20T12:00:00Z",
    closed_at: "2026-12-21T08:15:00Z",
  },
  {
    id: "00000000-0000-4000-8000-0000000000f5",
    target_type: "review",
    target_label: null,
    reason: "inappropriate_content",
    status: "closed",
    outcome: "no_violation",
    created_at: "2026-12-18T10:00:00Z",
    closed_at: "2026-12-19T16:40:00Z",
  },
];

export function ReportsGallery() {
  return (
    <div className={styles.stack}>
      <p>{t("dev.reports.buttons")}</p>
      <div className={reportStyles.row}>
        <ReportButton
          targetType="listing"
          targetId={TARGET}
          mode="member"
          returnTo="/dev/ui"
          preview
        />
      </div>
      <div className={reportStyles.row}>
        <ReportButton targetType="wanted" targetId={TARGET} mode="guest" returnTo="/dev/ui" />
      </div>
      <div className={reportStyles.row}>
        <ReportMenu
          variant="header"
          targetType="user"
          targetId={TARGET}
          menuLabel={t("reports.button.profileMenu")}
          itemLabel={t("reports.button.user")}
          mode="member"
          returnTo="/dev/ui"
          preview
        />
        <ReportMenu
          variant="message"
          targetType="message"
          targetId={TARGET}
          menuLabel={t("reports.button.messageMenu")}
          itemLabel={t("reports.button.message")}
          mode="member"
          returnTo="/dev/ui"
          preview
        />
      </div>

      <p>{t("dev.reports.form")}</p>
      <Card>
        <ReportPanel
          targetType="listing"
          idPrefix="gallery-report-empty"
          view={{ kind: "form" }}
          reason=""
          details=""
          errors={{}}
          problem={null}
          sending={false}
        />
      </Card>

      <p>{t("dev.reports.formError")}</p>
      <Card>
        <ReportPanel
          targetType="message"
          idPrefix="gallery-report-error"
          view={{ kind: "form" }}
          reason="other"
          details=""
          errors={{ details: t("reports.error.detailsRequired") }}
          problem={t("reports.error.failed")}
          sending={false}
        />
      </Card>

      <p>{t("dev.reports.formReview")}</p>
      <Card>
        <ReportPanel
          targetType="review"
          idPrefix="gallery-report-review"
          view={{ kind: "form" }}
          reason="harassment"
          details=""
          errors={{}}
          problem={null}
          sending={false}
        />
      </Card>

      <p>{t("dev.reports.done")}</p>
      <Card>
        <ReportPanel
          targetType="conversation"
          idPrefix="gallery-report-done"
          view={{ kind: "done", duplicate: false, canBlock: true, blocked: false }}
          reason=""
          details=""
          errors={{}}
          problem={null}
          sending={false}
        />
      </Card>
      <Card>
        <ReportPanel
          targetType="conversation"
          idPrefix="gallery-report-blocked"
          view={{ kind: "done", duplicate: false, canBlock: true, blocked: true }}
          reason=""
          details=""
          errors={{}}
          problem={null}
          sending={false}
        />
      </Card>
      <Card>
        <ReportPanel
          targetType="listing"
          idPrefix="gallery-report-duplicate"
          view={{ kind: "done", duplicate: true, canBlock: false, blocked: false }}
          reason=""
          details=""
          errors={{}}
          problem={null}
          sending={false}
        />
      </Card>

      <p>{t("dev.reports.cards")}</p>
      <ul className={reportStyles.list}>
        {CARDS.map((report) => (
          <ReportCard key={report.id} report={report} />
        ))}
      </ul>
    </div>
  );
}
