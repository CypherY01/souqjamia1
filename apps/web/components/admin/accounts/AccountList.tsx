// /admin/accounts (task 7.4, API087, DEC114 a to c): the search form and the members found. The
// form is a GET search that works without JavaScript. A card per member at 360 and 768 in three
// lines: the picture and the name; the state and its end; the join date and the role. From 1440
// the same markup is a row with columns. No email in the list. No "use client".
import { formatDateTime, t } from "@souq/i18n";
import type { AdminAccountRow } from "../../../lib/admin/accounts";
import { cx } from "../../../lib/cx";
import { publicImageSet } from "../../../lib/media/public";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { Avatar } from "../../ui/Avatar";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { DateText } from "../../ui/Display";
import { TextField } from "../../ui/Field";
import styles from "./accounts.module.css";

export function AccountSearch({
  q,
  status,
  owner,
  error,
}: {
  q: string;
  status: string | null;
  owner: boolean;
  error?: string;
}) {
  return (
    <form role="search" action={routes.admin.accounts} method="get" className={styles.search}>
      <div className={styles.searchField}>
        <TextField
          id="account-search"
          name="q"
          type="search"
          label={t("admin.accounts.search")}
          hint={owner ? t("admin.accounts.searchHintOwner") : t("admin.accounts.searchHint")}
          error={error}
          defaultValue={q}
          maxChars={400}
          autoComplete="off"
          optional
          optionalMark={false}
        />
      </div>
      {status !== null && <input type="hidden" name="status" value={status} />}
      <Button type="submit" variant="primary">
        {t("admin.accounts.submit")}
      </Button>
    </form>
  );
}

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
                  <Badge variant="neutral">
                    {t(`admin.accounts.state.${item.account_status}`)}
                  </Badge>
                  {item.deletion_requested_at !== null && (
                    <Badge variant="neutral">{t("admin.accounts.state.deletion")}</Badge>
                  )}
                </span>
                {item.suspended_until !== null && (
                  <span className={styles.areaUntil}>
                    <span className={styles.label}>{t("admin.accounts.until")} </span>
                    {formatDateTime(item.suspended_until)}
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
