// Task m3 (DEC117 d, m and s): the home page's parts: three numbers that open their lists (a zero
// stays shown), the three oldest open cases or one line when none waits, and the shortcuts.
import {
  ChevronLeft,
  EyeOff,
  Flag,
  KeyRound,
  Plus,
  Search,
  UserCog,
  UserX,
  type LucideIcon,
} from "lucide-react";
import { t } from "@souq/i18n";
import type { AdminHomeCounts } from "../../lib/admin/home";
import type { AdminReportSummary } from "../../lib/admin/reports";
import { routes } from "../../lib/routes";
import { SafeText } from "../text/SafeText";
import { RelativeDate } from "../ui/Display";
import { caseTargetText } from "./reports/labels";
import styles from "./admin.module.css";

const icon = { size: 20, "aria-hidden": true, focusable: "false" } as const;

export function HomeStats({ counts }: { counts: AdminHomeCounts }) {
  const items: {
    key: "reports" | "suspended" | "hidden";
    n: number;
    href: string;
    Icon: LucideIcon;
  }[] = [
    { key: "reports", n: counts.openReports, href: routes.admin.reports, Icon: Flag },
    {
      key: "suspended",
      n: counts.suspended,
      href: `${routes.admin.accounts}?status=suspended`,
      Icon: UserX,
    },
    {
      key: "hidden",
      n: counts.hidden.listing + counts.hidden.wanted + counts.hidden.review,
      href: hiddenHref(counts),
      Icon: EyeOff,
    },
  ];
  return (
    <ul className={styles.stats} aria-label={t("admin.home.stats.label")}>
      {items.map(({ key, n, href, Icon }) => (
        <li key={key}>
          <a className={styles.stat} href={href} data-home-stat={key} data-count={n}>
            <Icon {...icon} />
            <b>{n}</b>
            <span>{t(`admin.home.stats.${key}`)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The first tab that holds something hidden, so the number never opens an empty list. */
function hiddenHref({ hidden }: AdminHomeCounts): string {
  const type = (["listing", "wanted", "review"] as const).find((value) => hidden[value] > 0);
  return type === undefined || type === "listing"
    ? routes.admin.content
    : `${routes.admin.content}?type=${type}`;
}

export function HomeOldest({ items, now }: { items: AdminReportSummary[]; now: Date }) {
  if (items.length === 0) {
    return (
      <p className={styles.panelCard} data-home-no-reports="">
        {t("admin.home.noReports")}
      </p>
    );
  }
  return (
    <section className={styles.panelCard} aria-labelledby="home-oldest" data-home-oldest="">
      <div className={styles.cardHead}>
        <h2 id="home-oldest">{t("admin.home.oldest")}</h2>
        <a href={routes.admin.reports}>{t("admin.home.allReports")}</a>
      </div>
      <ul className={styles.rows}>
        {items.map((item) => (
          <li key={item.id}>
            <a className={styles.rowLink} href={routes.admin.report(item.id)}>
              <span className={styles.rowText}>
                <b>
                  <SafeText
                    text={caseTargetText(item.target_type, item.target_label)}
                    newTabLabel={t("ui.newTab")}
                    links={false}
                  />
                </b>
                <span className={styles.quiet}>{t(`reports.reason.${item.reason}.label`)}</span>
              </span>
              <span className={styles.quiet}>
                <RelativeDate value={item.created_at} now={now} />
              </span>
              <ChevronLeft {...icon} size={18} />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HomeShortcuts({ owner, assignment }: { owner: boolean; assignment: boolean }) {
  const items: { label: string; href: string; Icon: LucideIcon }[] = [
    { label: t("admin.home.shortcuts.search"), href: routes.admin.accounts, Icon: Search },
    ...(assignment
      ? [
          {
            label: t("admin.home.shortcuts.mine"),
            href: `${routes.admin.reports}?assigned=me`,
            Icon: UserCog,
          },
        ]
      : []),
    ...(owner
      ? [{ label: t("admin.home.shortcuts.add"), href: routes.admin.rolesAdd, Icon: Plus }]
      : []),
    { label: t("admin.permissions.title"), href: routes.admin.permissions, Icon: KeyRound },
  ];
  return (
    <section className={styles.panelCard} aria-labelledby="home-shortcuts">
      <h2 id="home-shortcuts">{t("admin.home.shortcuts.title")}</h2>
      <ul className={styles.rows}>
        {items.map(({ label, href, Icon }) => (
          <li key={href}>
            <a className={styles.rowLink} href={href}>
              <Icon {...icon} />
              <span className={styles.rowText}>{label}</span>
              <ChevronLeft {...icon} size={18} />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
