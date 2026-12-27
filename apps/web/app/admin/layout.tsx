// /admin (task 7.1, FR54, DEC29, DEC38, DEC109 c and h): the admin panel's frame. A guest or a
// restricted account goes where every member page sends it; a member without a role gets the
// generic 404 (the panel is not revealed); a staff member who must finish their account is told
// so. Without a live admin session the panel asks for the password (AdminGate), which starts
// one; with it, the sections that exist (AdminNav) and the page. Not indexed. Task m3 (DEC117): all
// three have the panel's own header, and the site's header and footer are hidden (globals.css).
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { t } from "@souq/i18n";
import { AdminFrame } from "../../components/admin/AdminFrame";
import { AdminGate } from "../../components/admin/AdminGate";
import { AdminNav } from "../../components/admin/AdminNav";
import styles from "../../components/admin/admin.module.css";
import { Alert } from "../../components/ui/Alert";
import { LinkButton } from "../../components/ui/Button";
import { loadAdminHomeCounts } from "../../lib/admin/home-pages";
import { adminMetadata, requireStaffPage } from "../../lib/admin/pages";
import { serverEnv } from "../../lib/env";
import { routes } from "../../lib/routes";

export const dynamic = "force-dynamic";

// Owner review of 7.1, items 2 and 3: the generic 404 title for anyone without a role.
export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.title");
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const state = await requireStaffPage();
  if (state.kind === "blocked") {
    return (
      <AdminFrame>
        <div className={styles.gate}>
          <h1>{t("admin.title")}</h1>
          <Alert variant="warning" title={t("ui.alert.warning")}>
            {t("admin.blocked")}
          </Alert>
          <p>
            <LinkButton href={routes.account.home}>{t("layout.header.member.account")}</LinkButton>
          </p>
        </div>
      </AdminFrame>
    );
  }
  if (state.kind === "gate") {
    return (
      <AdminFrame>
        <AdminGate siteKey={serverEnv().NEXT_PUBLIC_TURNSTILE_SITE_KEY} expired={state.expired} />
      </AdminFrame>
    );
  }
  // Task 7.3: the open reports beside «البلاغات»; the menu still shows if the count fails.
  const counts = await loadAdminHomeCounts(state.auth);
  return (
    <AdminFrame>
      <div className={styles.shell}>
        <AdminNav
          owner={state.auth.state.roles.includes("owner")}
          openReports={counts?.openReports ?? null}
        />
        <div className={styles.content}>{children}</div>
      </div>
    </AdminFrame>
  );
}
