// /admin (task m3, FR54, DEC117): the panel's home: the welcome card (closed once per browser),
// three numbers, the oldest waiting cases and the shortcuts. No metrics (task 7.9). A failed read
// says so in its place and the rest still shows.
import { cookies } from "next/headers";
import { t } from "@souq/i18n";
import { HomeOldest, HomeShortcuts, HomeStats } from "../../components/admin/HomeView";
import { Welcome } from "../../components/admin/Welcome";
import styles from "../../components/admin/admin.module.css";
import { SafeText } from "../../components/text/SafeText";
import { LinkButton } from "../../components/ui/Button";
import { ErrorState } from "../../components/ui/States";
import { loadAdminHomeCounts, loadOldestReports } from "../../lib/admin/home-pages";
import { requireStaffPage } from "../../lib/admin/pages";
import { WELCOME_COOKIE } from "../../lib/admin/welcome";
import { routes } from "../../lib/routes";

export const dynamic = "force-dynamic";

export default async function AdminHomePage() {
  const state = await requireStaffPage();
  if (state.kind !== "live") return null;
  const owner = state.auth.state.roles.includes("owner");
  const [counts, oldest, jar] = await Promise.all([
    loadAdminHomeCounts(state.auth),
    loadOldestReports(state.auth),
    cookies(),
  ]);
  return (
    <div className={styles.stack}>
      <h1>
        <SafeText
          text={t("admin.home.greeting", { name: state.auth.state.displayName })}
          newTabLabel={t("ui.newTab")}
          links={false}
        />
      </h1>
      {!jar.has(WELCOME_COOKIE) && <Welcome role={owner ? "owner" : "moderator"} />}
      {counts === null ? (
        <p className={styles.panelCard}>{t("admin.home.stats.error")}</p>
      ) : (
        <HomeStats counts={counts} />
      )}
      <div className={styles.homeGrid}>
        {oldest === null ? (
          <ErrorState
            title={t("admin.cases.errorTitle")}
            action={
              <LinkButton href={routes.admin.home} variant="secondary">
                {t("admin.cases.retry")}
              </LinkButton>
            }
          />
        ) : (
          <HomeOldest items={oldest} now={new Date()} />
        )}
        <HomeShortcuts owner={owner} assignment={counts?.moderatorActive ?? false} />
      </div>
    </div>
  );
}
