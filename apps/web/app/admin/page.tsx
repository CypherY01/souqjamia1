// /admin «لوحة الإدارة» (task 7.1, FR54, DEC109 h): the staff member's roles and when the admin
// session ends (DEC38). Task 7.3: one line «بلاغات مفتوحة: N» with a link to the queue. The metrics
// come with task 7.9, each section with its own task.
import { t } from "@souq/i18n";
import styles from "../../components/admin/admin.module.css";
import { DateTimeText } from "../../components/ui/Display";
import { requireStaffPage } from "../../lib/admin/pages";
import { loadAdminCounts } from "../../lib/admin/report-pages";
import { routes } from "../../lib/routes";

export const dynamic = "force-dynamic";

export default async function AdminHomePage() {
  const state = await requireStaffPage();
  if (state.kind !== "live") return null;
  const counts = await loadAdminCounts(state.auth);
  const roles = state.auth.state.roles.map((role) => t(`admin.roles.${role}`)).join("، ");
  return (
    <>
      <h1>{t("admin.title")}</h1>
      <div className={styles.lines}>
        <p>
          <bdi>{state.auth.state.displayName}</bdi>
        </p>
        <p>{t("admin.home.yourRoles", { roles })}</p>
        <p>
          {t("admin.home.expires")} <DateTimeText value={state.expiresAt} />
        </p>
        {counts !== null && (
          <p data-home-open-reports={counts.open}>
            {t("admin.home.openReports", { count: String(counts.open) })}{" "}
            <a href={routes.admin.reports}>{t("admin.home.openReportsLink")}</a>
          </p>
        )}
      </div>
    </>
  );
}
