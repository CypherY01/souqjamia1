// /admin/reports/{id} «قضية بلاغ» (task 7.3, FR54, FR67, API084, SEC09, TC57, TC76, DEC112, DEC113):
// one case for a staff member who may review it (else the same «القضية غير متاحة»); each opening
// is audited (report.case_viewed). The head (what was reported, its status and reviewer, «خذ
// القضية» or «أسند…»), the report, the member's account now, the evidence captured with the report,
// the other reports on the same target; the decision panel beside it from 1440, a fixed
// «اتخذ قراراً» below that; a closed case shows its decision instead. Read on the server through
// app.admin_report() and its companions (DEC77). Distinct states: the case, not available, and a
// failed read with a retry.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { BackLink } from "../../../../components/admin/BackLink";
import { CaseAssign, CaseDecision } from "../../../../components/admin/reports/CaseActions";
import {
  AccountLine,
  CaseDecided,
  CaseEvidence,
  CaseRelated,
  CaseReport,
} from "../../../../components/admin/reports/CaseView";
import { CaseStatusBadge } from "../../../../components/admin/reports/CaseStatusBadge";
import { caseTargetText } from "../../../../components/admin/reports/labels";
import styles from "../../../../components/admin/reports/reports.module.css";
import { SafeText } from "../../../../components/text/SafeText";
import { LinkButton } from "../../../../components/ui/Button";
import { ErrorState } from "../../../../components/ui/States";
import { loadAdminHomeCounts } from "../../../../lib/admin/home-pages";
import { adminMetadata, requireStaffPage } from "../../../../lib/admin/pages";
import { loadAdminCase } from "../../../../lib/admin/report-pages";
import { serverEnv } from "../../../../lib/env";
import { routes } from "../../../../lib/routes";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.cases.caseTitle");
}

export default async function AdminReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const state = await requireStaffPage(routes.admin.report(id));
  if (state.kind !== "live") return null;
  const [result, home] = await Promise.all([
    loadAdminCase(state.auth, id),
    loadAdminHomeCounts(state.auth),
  ]);
  const back = <BackLink href={routes.admin.reports}>{t("admin.cases.back")}</BackLink>;
  if (result.kind !== "ok") {
    return (
      <div className={styles.page}>
        {back}
        <h1>{t("admin.cases.caseTitle")}</h1>
        {result.kind === "not_found" ? (
          <ErrorState title={t("admin.case.notFoundTitle")} body={t("admin.case.notFoundBody")} />
        ) : (
          <ErrorState
            title={t("admin.case.loadError")}
            body={t("admin.cases.errorBody")}
            action={
              <LinkButton href={routes.admin.report(id)} variant="secondary">
                {t("admin.cases.retry")}
              </LinkButton>
            }
          />
        )}
      </div>
    );
  }
  const { detail } = result;
  const owner = state.auth.state.roles.includes("owner");
  // DEC117 m: who the case is assigned to matters only with more than one reviewer.
  const assignment = home?.moderatorActive ?? false;
  return (
    <div className={styles.case} data-admin-case={detail.status}>
      <div className={styles.caseHead}>
        {back}
        <h1>
          <SafeText
            text={caseTargetText(detail.target_type, detail.target_label)}
            newTabLabel={t("ui.newTab")}
            links={false}
          />
        </h1>
        <div className={styles.headFacts}>
          <CaseStatusBadge status={detail.status} />
          {assignment && (
            <>
              <span className={styles.muted}>
                {detail.assigned_to === null
                  ? t("admin.cases.unassigned")
                  : t("admin.cases.assignedTo", {
                      name: detail.assigned_name ?? t("admin.cases.noName"),
                    })}
              </span>
              <CaseAssign
                detail={detail}
                viewerId={state.auth.identity.userId}
                owner={owner}
                reviewers={result.reviewers}
              />
            </>
          )}
        </div>
        <AccountLine detail={detail} />
      </div>
      <div className={styles.caseSide}>
        {detail.decision !== null ? (
          <CaseDecided detail={detail} />
        ) : (
          <CaseDecision
            detail={detail}
            owner={owner}
            now={result.now.toISOString()}
            siteKey={serverEnv().NEXT_PUBLIC_TURNSTILE_SITE_KEY}
          />
        )}
      </div>
      <div className={styles.caseMain}>
        <CaseReport detail={detail} now={result.now} />
        <CaseEvidence detail={detail} />
        <CaseRelated detail={detail} />
      </div>
    </div>
  );
}
