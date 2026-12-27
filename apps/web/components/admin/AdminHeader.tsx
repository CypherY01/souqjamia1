// Task m3 (DEC117): the admin panel's own header, instead of the site's (globals.css hides the
// site's header and footer while the panel shows, data-admin-frame): the name, «وضع الإدارة» and
// «ارجع للموقع». No search and no «أضف إعلاناً». The password screen has it too. The links leave
// through a full load, so no page of the panel stays in the browser's router.
import { LogOut } from "lucide-react";
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import styles from "./admin.module.css";

export function AdminHeader() {
  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <a className={styles.logo} href={routes.admin.home} aria-label={t("admin.header.home")}>
          {t("common.app.name")}
        </a>
        <span className={styles.mode}>{t("admin.header.mode")}</span>
        <a className={styles.leave} href={routes.home}>
          <LogOut size={18} aria-hidden="true" focusable="false" />
          {t("admin.header.back")}
        </a>
      </div>
    </header>
  );
}
