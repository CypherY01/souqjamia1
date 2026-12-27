// /admin/permissions «صلاحياتك» (task m3, DEC29, DEC109 c, DEC117 k and l): what the owner and the
// moderator may do, the reader's column marked, and one line on when the admin session ends. Opened
// from the welcome card and the shortcuts; no section of the menu.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { BackLink } from "../../../components/admin/BackLink";
import { PermissionTable } from "../../../components/admin/Permissions";
import styles from "../../../components/admin/admin.module.css";
import { cx } from "../../../lib/cx";
import { adminMetadata, requireStaffPage } from "../../../lib/admin/pages";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.permissions.title");
}

export default async function AdminPermissionsPage() {
  const state = await requireStaffPage(routes.admin.permissions);
  if (state.kind !== "live") return null;
  return (
    <div className={cx(styles.stack, styles.narrow)}>
      <BackLink href={routes.admin.home}>{t("admin.nav.home")}</BackLink>
      <h1>{t("admin.permissions.title")}</h1>
      <PermissionTable role={state.auth.state.roles.includes("owner") ? "owner" : "moderator"} />
      <p className={styles.quiet}>{t("admin.permissions.session")}</p>
    </div>
  );
}
