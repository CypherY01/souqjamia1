// /admin/accounts (task 7.4, API087, DEC114 a to c): the members found. A card per member at 360 and 768 in three
// lines: the picture and the name; the state and its end; the join date and the role. From 1440
// the same markup is a row with columns. No email in the list. No "use client".
import { t } from "@souq/i18n";
import type { AdminAccountRow } from "../../../lib/admin/accounts";
import { cx } from "../../../lib/cx";
import { publicImageSet } from "../../../lib/media/public";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { Avatar } from "../../ui/Avatar";
import { Badge } from "../../ui/Badge";
import { DateText } from "../../ui/Display";
import { AccountStateBadge } from "../AccountStateBadge";
import styles from "./accounts.module.css";

export function AccountList({
  items,
  supabaseUrl,
}: {
  items: AdminAccountRow[];
  supabaseUrl: string;
}) {
  return (
    <div className={styles.list}>
      <div className={styles.listHead} aria-hidden="true">
        <span>{t("admin.accounts.columns.member")}</span>
        <span>{t("admin.accounts.columns.state")}</span>
        <span>{t("admin.accounts.columns.until")}</span>
        <span>{t("admin.accounts.columns.role")}</span>
        <span>{t("admin.accounts.columns.joined")}</span>
      </div>
      <ul className={styles.rows} data-admin-account-list="">
        {items.map((item) => (
          <li key={item.id}>
            <a
              className={styles.row}
              href={routes.admin.account(item.id)}
              data-admin-account={item.id}
            >
              <span className={cx(styles.member, styles.areaMember)}>
                <Avatar
                  name={item.display_name}
                  image={
                    item.avatar_media_id === null
                      ? null
                      : publicImageSet(supabaseUrl, item.avatar_media_id)
                  }
                  size="sm"
                  decorative
                />
                <span className={styles.name}>
                  <SafeText text={item.display_name} newTabLabel={t("ui.newTab")} links={false} />
                </span>
              </span>
              <span className={styles.line}>
                <span className={styles.areaState}>
                  <AccountStateBadge status={item.account_status} />
                  {item.deletion_requested_at !== null && (
                    <Badge variant="neutral">{t("admin.accounts.state.deletion")}</Badge>
                  )}
                </span>
                {item.suspended_until !== null && (
                  <span className={styles.areaUntil}>
                    <span className={styles.label}>{t("admin.accounts.until")} </span>
                    <DateText value={item.suspended_until} />
                  </span>
                )}
              </span>
              <span className={cx(styles.line, styles.quiet)}>
                <span className={styles.areaJoined}>
                  <span className={styles.label}>{t("admin.accounts.joined")} </span>
                  <DateText value={item.joined_at} />
                </span>
                {item.roles.length > 0 && (
                  <span className={styles.areaRole}>
                    <span className={styles.label}>{t("admin.accounts.role")} </span>
                    {item.roles.map((role) => t(`admin.roles.${role}`)).join("، ")}
                  </span>
                )}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
