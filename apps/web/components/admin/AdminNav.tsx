"use client";
// Task m3 (DEC117 a and b): the admin panel's sections, each an icon and its name: a fixed bar at
// the bottom on a phone (one row: five for the owner, four for a moderator), a narrow column from
// 768 and a wider one from 1440. Only the sections that exist: «الأدوار» for the owner role. On a
// phone, a page with a fixed action («اتخذ قراراً») shows that instead (admin.module.css).
import { Flag, House, Layers, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import styles from "./admin.module.css";

interface Item {
  href: string;
  label: string;
  icon: LucideIcon;
  count?: number | null;
}

export function AdminNav({ owner, openReports }: { owner: boolean; openReports: number | null }) {
  const path = usePathname();
  const items: Item[] = [
    { href: routes.admin.home, label: t("admin.nav.home"), icon: House },
    {
      href: routes.admin.reports,
      label: t("admin.nav.reports"),
      icon: Flag,
      count: openReports,
    },
    { href: routes.admin.accounts, label: t("admin.nav.accounts"), icon: Users },
    { href: routes.admin.content, label: t("admin.nav.content"), icon: Layers },
    ...(owner
      ? [{ href: routes.admin.roles, label: t("admin.nav.roles"), icon: ShieldCheck }]
      : []),
  ];
  return (
    <nav aria-label={t("admin.nav.label")} className={styles.nav} data-admin-nav="">
      <ul>
        {items.map(({ href, label, icon: SectionIcon, count = null }) => (
          <li key={href}>
            <Link
              href={href}
              aria-current={
                path === href
                  ? "page"
                  : href !== routes.admin.home && path.startsWith(`${href}/`)
                    ? "location"
                    : undefined
              }
            >
              <SectionIcon size={20} aria-hidden="true" focusable="false" />
              <span>
                {label}
                {count !== null && (
                  <span className="visually-hidden">
                    {t("admin.nav.openCount", { count: String(count) })}
                  </span>
                )}
              </span>
              {count !== null && count > 0 && (
                <span className={styles.navCount} aria-hidden="true">
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
