"use client";
// Task 7.1 (DEC109 h): the admin panel's sections. Only the sections that exist: «الرئيسية»,
// «البلاغات» with its open count (task 7.3), «الأعضاء» (task 7.4), «المحتوى» (task 7.5), and «الأدوار»
// for the owner role (API100 to API102). Each later task adds its own (7.6 to 7.9).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import styles from "./admin.module.css";

export function AdminNav({ owner, openReports }: { owner: boolean; openReports: number | null }) {
  const path = usePathname();
  const items = [
    { href: routes.admin.home, label: t("admin.nav.home"), count: null, section: false },
    {
      href: routes.admin.reports,
      label: t("admin.nav.reports"),
      count: openReports,
      section: true,
    },
    { href: routes.admin.accounts, label: t("admin.nav.accounts"), count: null, section: true },
    { href: routes.admin.content, label: t("admin.nav.content"), count: null, section: true },
    ...(owner
      ? [{ href: routes.admin.roles, label: t("admin.nav.roles"), count: null, section: false }]
      : []),
  ];
  return (
    <nav aria-label={t("admin.nav.label")} className={styles.nav}>
      <p className={styles.navTitle}>{t("admin.title")}</p>
      <ul className={styles.navList}>
        {items.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              className={styles.navLink}
              aria-current={
                path === item.href
                  ? "page"
                  : item.section && path.startsWith(`${item.href}/`)
                    ? "location"
                    : undefined
              }
              aria-label={
                item.count === null
                  ? undefined
                  : t("admin.nav.reportsCount", { count: String(item.count) })
              }
            >
              {item.label}
              {item.count !== null && item.count > 0 && (
                <span className={styles.navCount} aria-hidden="true">
                  {item.count}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
