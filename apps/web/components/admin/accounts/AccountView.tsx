// /admin/accounts/{id} (task 7.4, DEC114 d, s and z): a member's page, rendered on the server: the
// head (avatar, name, state), the facts, the open cases with direct links, and the actions, the
// last five first. No conversations, offers, deals or WhatsApp number (DEC114 d). Member text
// and the staff's reasons always through SafeText without links. No "use client".
import type { ReactNode } from "react";
import { formatDateTime, t } from "@souq/i18n";
import type { AccountHistoryItem, AdminAccountDetail } from "../../../lib/admin/accounts";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { Avatar } from "../../ui/Avatar";
import { Badge } from "../../ui/Badge";
import { LinkButton } from "../../ui/Button";
import { DateText, DateTimeText, RelativeDate } from "../../ui/Display";
import { AccountStateBadge } from "../AccountStateBadge";
import { accountReportText } from "../reports/labels";
import caseStyles from "../reports/reports.module.css";
import styles from "./accounts.module.css";

function Plain({ text }: { text: string }) {
  return <SafeText text={text} newTabLabel={t("ui.newTab")} links={false} />;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={caseStyles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function AccountHead({ detail }: { detail: AdminAccountDetail }) {
  return (
    <>
      <div className={styles.head}>
        <Avatar name={detail.display_name} image={detail.avatar} size="md" decorative />
        <div className={styles.headText}>
          <h1>
            <Plain text={detail.display_name} />
          </h1>
          <div className={caseStyles.headFacts}>
            <AccountStateBadge status={detail.account_status} />
            {detail.roles.map((role) => (
              <Badge key={role} variant="neutral">
                {t(`admin.roles.${role}`)}
              </Badge>
            ))}
            {detail.public_page && (
              <a href={routes.profile(detail.id)}>{t("admin.case.openProfile")}</a>
            )}
          </div>
        </div>
      </div>
      {detail.account_status === "banned" && (
        <p className={caseStyles.accountLine} data-account-state="banned">
          {t("admin.case.account.banned")}
        </p>
      )}
      {detail.account_status === "suspended" && detail.suspended_until !== null && (
        <p className={caseStyles.accountLine} data-account-state="suspended">
          {t("admin.case.account.suspended", { date: formatDateTime(detail.suspended_until) })}
        </p>
      )}
      {detail.deletion_requested_at !== null && (
        <p className={caseStyles.accountLine} data-account-deletion="">
          {t("admin.account.deletionPending", {
            date: formatDateTime(detail.deletion_requested_at),
          })}
        </p>
      )}
    </>
  );
}

export function AccountFacts({ detail }: { detail: AdminAccountDetail }) {
  return (
    <section className={caseStyles.block} aria-labelledby="account-facts">
      <h2 id="account-facts">{t("admin.account.facts")}</h2>
      <dl className={styles.facts}>
        {detail.email !== null && (
          <Fact label={t("admin.account.email")}>
            <bdi dir="ltr">{detail.email}</bdi>
          </Fact>
        )}
        <Fact label={t("admin.account.joined")}>
          <DateText value={detail.joined_at} />
        </Fact>
        <Fact label={t("admin.account.listings")}>
          <bdi>{detail.active_listings}</bdi>
        </Fact>
        <Fact label={t("admin.account.wanted")}>
          <bdi>{detail.active_wanted}</bdi>
        </Fact>
      </dl>
    </section>
  );
}

/** DEC114 z: «بلاغات مفتوحة: N» with the cases themselves; each link says the reason. */
export function AccountReports({ detail, now }: { detail: AdminAccountDetail; now: Date }) {
  const more = detail.reports_total - detail.reports.length;
  return (
    <section className={caseStyles.block} aria-labelledby="account-reports">
      <h2 id="account-reports" data-account-open-reports={detail.reports_total}>
        {t("admin.home.openReports", { count: String(detail.reports_total) })}
      </h2>
      {detail.reports.length === 0 ? (
        <p className={caseStyles.muted}>{t("admin.account.noReports")}</p>
      ) : (
        <ul className={styles.items}>
          {detail.reports.map((item) => (
            <li key={item.id} className={styles.item}>
              <a href={routes.admin.report(item.id)} className={styles.itemLink}>
                <Plain text={accountReportText(item.target_type, item.target_label, item.reason)} />
              </a>
              <p className={styles.itemMeta}>
                <Badge variant="neutral">{t(`admin.cases.status.${item.status}`)}</Badge>
                <RelativeDate value={item.created_at} now={now} />
              </p>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className={caseStyles.muted}>
          {t("admin.account.moreReports", { count: String(more) })}
        </p>
      )}
    </section>
  );
}

function actionText(item: AccountHistoryItem): string {
  if (item.action === "suspend" && item.suspend_days !== null) {
    return t(
      `admin.accountAction.options.${item.suspend_days === 7 ? "suspend_7d" : "suspend_30d"}`,
    );
  }
  if (item.action === "hide_content" || item.action === "unhide_content") {
    return t(`admin.account.action.${item.action}`, {
      type: t(`admin.cases.type.${item.target_type}`),
    });
  }
  return t(`admin.account.action.${item.action}`);
}

function HistoryItem({ item }: { item: AccountHistoryItem }) {
  return (
    <li className={styles.item} data-account-action={item.action}>
      <p className={styles.itemTitle}>{actionText(item)}</p>
      <p className={styles.itemMeta}>
        <DateTimeText value={item.created_at} />
        {item.reversed_at !== null && (
          <span>{t("admin.account.reversed", { date: formatDateTime(item.reversed_at) })}</span>
        )}
        {item.reversed_at === null && item.ends_at !== null && (
          <span>{t("admin.account.ends", { date: formatDateTime(item.ends_at) })}</span>
        )}
      </p>
      {item.notice_reason !== null && (
        <p>
          <span className={caseStyles.muted}>{t("admin.account.toldReason")}</span>{" "}
          {t(`reports.reason.${item.notice_reason}.label`)}
        </p>
      )}
      {item.previous_name !== null && (
        <p>
          <span className={caseStyles.muted}>{t("admin.account.previousName")}</span>{" "}
          <Plain text={item.previous_name} />
        </p>
      )}
      {item.target_type !== "user" && (
        <p>
          <a href={routes.admin.contentItem(item.target_type, item.target_id)}>
            {t("admin.account.openContent")}
          </a>
        </p>
      )}
      {item.own_report ? (
        <p className={caseStyles.muted}>{t("admin.account.ownReport")}</p>
      ) : (
        <>
          {item.reason !== null && (
            <p className={styles.staffReason}>
              <span className={caseStyles.muted}>{t("admin.account.staffReason")}</span>{" "}
              <Plain text={item.reason} />
            </p>
          )}
          <p>
            <span className={caseStyles.muted}>{t("admin.account.by")}</span>{" "}
            <bdi>{item.actor_name ?? t("admin.cases.noName")}</bdi>
            {item.report_id !== null && (
              <>
                {" "}
                <a href={routes.admin.report(item.report_id)}>{t("admin.account.openCase")}</a>
              </>
            )}
          </p>
        </>
      )}
    </li>
  );
}

/** DEC114 s: the last five, then «عرض الكل» (a link, so it works without JavaScript). */
export function AccountHistory({ detail }: { detail: AdminAccountDetail }) {
  return (
    <section className={caseStyles.block} aria-labelledby="history">
      <h2 id="history">{t("admin.account.history")}</h2>
      {detail.history.length === 0 ? (
        <p className={caseStyles.muted}>{t("admin.account.noHistory")}</p>
      ) : (
        <ul className={styles.items} data-account-history={detail.history_total}>
          {detail.history.map((item) => (
            <HistoryItem key={item.id} item={item} />
          ))}
        </ul>
      )}
      {detail.history_total > detail.history.length && (
        <p>
          <LinkButton
            href={`${routes.admin.account(detail.id)}?history=all#history`}
            variant="secondary"
            size="sm"
          >
            {t("admin.account.showAll", { count: String(detail.history_total) })}
          </LinkButton>
        </p>
      )}
    </section>
  );
}
