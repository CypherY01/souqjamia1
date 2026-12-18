"use client";
// Task 7.1 (DEC109 h): the admin panel's sections. Only the sections that exist: «الرئيسية», and
// «الأدوار» for the owner role (API100 to API102). Each later task adds its own (7.2 to 7.9).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import styles from "./admin.module.css";

export function AdminNav({ owner }: { owner: boolean }) {
  const path = usePathname();
  const items = [
    { href: routes.admin.home, label: t("admin.nav.home") },
    ...(owner ? [{ href: routes.admin.roles, label: t("admin.nav.roles") }] : []),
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
              aria-current={path === item.href ? "page" : undefined}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
