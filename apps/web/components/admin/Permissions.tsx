// Task m3 (DEC117 l): what each role may do, from STAFF_PERMISSIONS (@souq/domain, compared with
// the server by tests/integration/admin-home.test.ts): the table of «صلاحياتك», and the two lists of
// the second step of «أضف مشرفاً». The words «نعم» and «لا» with the icon, never color alone.
import { Check, X } from "lucide-react";
import { STAFF_PERMISSIONS } from "@souq/domain";
import { t } from "@souq/i18n";
import { cx } from "../../lib/cx";
import styles from "./admin.module.css";

function Mark({ allowed, size = 16 }: { allowed: boolean; size?: number }) {
  const Icon = allowed ? Check : X;
  return (
    <span className={allowed ? styles.yes : styles.no}>
      <Icon size={size} aria-hidden="true" focusable="false" />
    </span>
  );
}

export function PermissionTable({ role }: { role: "owner" | "moderator" }) {
  const roles = ["owner", "moderator"] as const;
  return (
    <section className={styles.panelCard} aria-label={t("admin.permissions.title")}>
      <table className={styles.permissions} data-permissions={role}>
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">{t("admin.permissions.column")}</span>
            </th>
            {roles.map((value) => (
              <th key={value} scope="col" className={cx(value === role && styles.mine)}>
                {value === role
                  ? t("admin.permissions.you", { role: t(`admin.roles.${value}`) })
                  : t(`admin.roles.${value}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {STAFF_PERMISSIONS.map((item) => (
            <tr key={item.key}>
              <th scope="row">{t(`admin.permissions.item.${item.key}`)}</th>
              {roles.map((value) => (
                <td key={value} className={cx(value === role && styles.mine)}>
                  <span className={styles.answer}>
                    <Mark allowed={item[value]} />
                    {item[value] ? t("admin.permissions.yes") : t("admin.permissions.no")}
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function ModeratorPermissions() {
  return (
    <>
      {([true, false] as const).map((allowed) => (
        <section
          key={String(allowed)}
          className={styles.panelCard}
          aria-labelledby={`moderator-${allowed ? "can" : "cannot"}`}
        >
          <h2 id={`moderator-${allowed ? "can" : "cannot"}`}>
            {allowed ? t("admin.grant.can") : t("admin.grant.cannot")}
          </h2>
          <ul className={styles.can}>
            {STAFF_PERMISSIONS.filter((item) => item.moderator === allowed).map((item) => (
              <li key={item.key}>
                <Mark allowed={allowed} size={18} />
                {t(`admin.permissions.item.${item.key}`)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
