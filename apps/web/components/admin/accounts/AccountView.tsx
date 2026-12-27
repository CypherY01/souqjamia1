// /admin/accounts/{id} (task 7.4, DEC114 d, s and z): a member's page, rendered on the server: the
// head (avatar, name, state), the facts, the open cases with direct links, and the actions, the
// last five first. No conversations, offers, deals or WhatsApp number (DEC114 d). Member text
// and the staff's reasons always through SafeText without links. No "use client".
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { formatDate, formatDateTime, formatRelative, t } from "@souq/i18n";
import type { AccountHistoryItem, AdminAccountDetail } from "../../../lib/admin/accounts";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { Avatar } from "../../ui/Avatar";
import { Badge } from "../../ui/Badge";
import { LinkButton } from "../../ui/Button";
import { DateText } from "../../ui/Display";
import { AccountStateBadge } from "../AccountStateBadge";
import adminStyles from "../admin.module.css";
import { accountReportText } from "../reports/labels";
import caseStyles from "../reports/reports.module.css";
import styles from "./accounts.module.css";

function Plain({ text }: { text: string }) {
  return <SafeText text={text} newTabLabel={t("ui.newTab")} links={false} />;
}

function Fact({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx(wide && styles.factWide)}>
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
        <p
          className={cx(caseStyles.accountLine, caseStyles.accountBanned)}
          data-account-state="banned"
        >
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
          <Fact label={t("admin.account.email")} wide>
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

/** DEC114 z, DEC117: «بلاغات مفتوحة: N» with the cases themselves: what, the reason and the age. */
export function AccountReports({ detail, now }: { detail: AdminAccountDetail; now: Date }) {
  const more = detail.reports_total - detail.reports.length;
  return (
    <section className={caseStyles.block} aria-labelledby="account-reports">
      <h2 id="account-reports" data-account-open-reports={detail.reports_total}>
        {t("admin.home.openReports", { count: String(detail.reports_total) })}
      </h2>
      {detail.reports.length > 0 && (
        <ul className={adminStyles.rows}>
          {detail.reports.map((item) => {
            const text = accountReportText(item.target_type, item.target_label, item.reason);
            return (
              <li key={item.id}>
                <a
                  href={routes.admin.report(item.id)}
                  className={adminStyles.rowLink}
                  data-account-report={item.id}
                >
                  <span className={adminStyles.rowText}>
                    <b>
                      <Plain text={text.title} />
                    </b>
                    <span className={adminStyles.quiet}>
                      {[text.reason, formatRelative(item.created_at, now)]
                        .filter((value) => value !== null)
                        .join(t("admin.cases.separator"))}
                    </span>
                  </span>
                  <ChevronLeft size={18} aria-hidden="true" focusable="false" />
                </a>
              </li>
            );
          })}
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
      <p>
        <b>{actionText(item)}</b>{" "}
        <span className={adminStyles.quiet}>
          <time dateTime={item.created_at} title={formatDateTime(item.created_at)}>
            {formatDate(item.created_at)}
          </time>
          {item.reversed_at !== null &&
            t("admin.cases.separator") +
              t("admin.account.reversed", { date: formatDate(item.reversed_at) })}
          {item.reversed_at === null &&
            item.ends_at !== null &&
            t("admin.cases.separator") +
              t("admin.account.ends", { date: formatDate(item.ends_at) })}
        </span>
      </p>
      {item.notice_reason !== null && (
        <p>
          {t("admin.account.toldReason", {
            reason: t(`reports.reason.${item.notice_reason}.label`),
          })}
        </p>
      )}
      {item.previous_name !== null && (
        <p>
          <Plain text={t("admin.account.previousName", { name: item.previous_name })} />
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
        <p className={cx(caseStyles.muted, styles.staffReason)}>
          <Plain
            text={[
              item.reason,
              t("admin.account.by", { name: item.actor_name ?? t("admin.cases.noName") }),
            ]
              .filter((value) => value !== null)
              .join(t("admin.cases.separator"))}
          />
          {item.report_id !== null && (
            <>
              {" "}
              <a href={routes.admin.report(item.report_id)}>{t("admin.account.openCase")}</a>
            </>
          )}
        </p>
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
