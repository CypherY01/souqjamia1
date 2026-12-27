// /admin/content (task 7.5, API089, DEC115 b): the listings, requests or reviews found. A card at
// 360 and 768 in three lines: the title (a review: its stars and the start of its comment); the
// state and the hiding in words; the owner and the date. From 1440 the same markup is a row with
// columns. The whole card is the link. Member text through SafeText without links. No
// "use client".
import { t } from "@souq/i18n";
import type { AdminContentRow } from "../../../lib/admin/content";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { Badge } from "../../ui/Badge";
import { DateText } from "../../ui/Display";
import { contentStatusText } from "./labels";
import styles from "./content.module.css";

function Plain({ text }: { text: string }) {
  return <SafeText text={text} newTabLabel={t("ui.newTab")} links={false} />;
}

export function ContentList({
  items,
  hiddenOnly = false,
}: {
  items: AdminContentRow[];
  /** DEC117: under the filter «المخفي» the reason alone, not «مخفي» on every row. */
  hiddenOnly?: boolean;
}) {
  const review = items[0]?.type === "review";
  return (
    <div className={cx(styles.list, review && styles.reviews)}>
      <div className={styles.listHead} aria-hidden="true">
        <span>{t("admin.contents.columns.content")}</span>
        <span>{t("admin.contents.columns.owner")}</span>
        {!review && <span>{t("admin.contents.columns.state")}</span>}
        <span>{t("admin.contents.columns.hidden")}</span>
        <span>{t("admin.contents.columns.date")}</span>
      </div>
      <ul className={styles.rows} data-admin-content-list={items[0]?.type ?? ""}>
        {items.map((item) => {
          const status = contentStatusText(item.type, item.status);
          return (
            <li key={item.id}>
              <a
                className={styles.row}
                href={routes.admin.contentItem(item.type, item.id)}
                data-admin-content={item.id}
              >
                <span className={cx(styles.title, styles.areaContent)}>
                  {item.rating !== null && (
                    <span className={styles.stars}>
                      {t("admin.case.evidence.stars", { rating: String(item.rating) })}
                    </span>
                  )}
                  <span className={styles.titleText}>
                    {item.title === null ? (
                      <span className={styles.quiet}>{t("admin.contents.noComment")}</span>
                    ) : (
                      <Plain text={item.title} />
                    )}
                  </span>
                </span>
                <span className={styles.line}>
                  {status !== null && (
                    <span className={styles.areaState}>
                      <Badge variant="neutral">{status}</Badge>
                    </span>
                  )}
                  <span className={styles.areaHidden}>
                    {item.hidden_at === null ? (
                      <span className={styles.quiet}>{t("admin.contents.visibleBadge")}</span>
                    ) : hiddenOnly && item.notice_reason !== null ? null : (
                      <Badge variant="urgent">{t("admin.contents.hiddenBadge")}</Badge>
                    )}
                    {item.notice_reason !== null && (
                      <span className={styles.reason}>
                        {t(`reports.reason.${item.notice_reason}.label`)}
                      </span>
                    )}
                  </span>
                </span>
                <span className={cx(styles.line, styles.quiet)}>
                  <span className={styles.areaOwner}>
                    <span className={styles.label}>
                      {item.type === "review"
                        ? t("admin.contents.author")
                        : t("admin.contents.owner")}{" "}
                    </span>
                    {item.owner_name === null ? (
                      t("admin.cases.noName")
                    ) : (
                      <Plain text={item.owner_name} />
                    )}
                  </span>
                  <span className={styles.areaDate}>
                    <span className={cx(item.hidden_at === null && styles.label)}>
                      {item.hidden_at === null
                        ? t("admin.contents.publishedAt")
                        : t("admin.contents.hiddenAt")}{" "}
                    </span>
                    <DateText value={item.hidden_at ?? item.created_at} />
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
