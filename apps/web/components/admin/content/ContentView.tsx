// /admin/content/{type}/{id} (task 7.5, DEC115): one listing, request or review, rendered on the
// server: the head (title, state and hiding), the facts with the owner's admin page, the text and
// the images in one section (DEC117), the open cases with direct links, and the hidings and their liftings.
// Nothing of a conversation, an offer or a deal. Member text and the staff's reasons always
// through SafeText without links. No "use client".
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatPrice,
  formatRelative,
  t,
} from "@souq/i18n";
import type { AdminContentDetail } from "../../../lib/admin/content";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { Badge, ConditionChip } from "../../ui/Badge";
import { DateText } from "../../ui/Display";
import adminStyles from "../admin.module.css";
import accountStyles from "../accounts/accounts.module.css";
import { EvidenceImage } from "../reports/EvidenceImage";
import caseStyles from "../reports/reports.module.css";
import { contentStatusText } from "./labels";
import styles from "./content.module.css";

function Plain({ text }: { text: string }) {
  return <SafeText text={text} newTabLabel={t("ui.newTab")} links={false} />;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function ContentHead({ detail }: { detail: AdminContentDetail }) {
  const status = contentStatusText(detail.type, detail.status);
  const publicHref =
    detail.type === "listing"
      ? routes.listing(detail.id)
      : detail.type === "wanted"
        ? routes.wantedItem(detail.id)
        : detail.subject_id === null
          ? null
          : `${routes.profile(detail.subject_id)}?tab=reviews`;
  return (
    <>
      <h1>
        {detail.type === "review" ? (
          t("admin.content.reviewTitle", { rating: String(detail.rating ?? 0) })
        ) : (
          <Plain text={detail.title ?? ""} />
        )}
      </h1>
      <div className={caseStyles.headFacts}>
        {status !== null && <Badge variant="neutral">{status}</Badge>}
        {detail.hidden_at !== null && (
          <Badge variant="urgent">{t("admin.contents.hiddenBadge")}</Badge>
        )}
        {detail.hidden_at !== null && (
          <span className={caseStyles.muted} data-content-hidden="">
            {detail.notice_reason === null
              ? t("admin.content.hiddenLineNoReason", { date: formatDate(detail.hidden_at) })
              : t("admin.content.hiddenLine", {
                  date: formatDate(detail.hidden_at),
                  reason: t(`reports.reason.${detail.notice_reason}.label`),
                })}
          </span>
        )}
        {detail.public_page && publicHref !== null && (
          <a href={publicHref}>
            {detail.type === "review"
              ? t("admin.content.openProfile")
              : t("admin.content.openPublic")}
          </a>
        )}
      </div>
    </>
  );
}

function Member({ id, name }: { id: string; name: string | null }) {
  if (name === null) return <>{t("admin.content.former")}</>;
  return (
    <a href={routes.admin.account(id)}>
      <Plain text={name} />
    </a>
  );
}

/** DEC117: the content in one section: the facts, the text and the images. */
export function ContentMain({ detail }: { detail: AdminContentDetail }) {
  return (
    <section className={caseStyles.block} aria-labelledby="content-facts">
      <h2 id="content-facts">{t(`admin.content.section.${detail.type}`)}</h2>
      <dl className={accountStyles.facts}>
        <Fact
          label={detail.type === "review" ? t("admin.content.author") : t("admin.content.owner")}
        >
          <Member id={detail.owner_id} name={detail.owner_name} />
        </Fact>
        {detail.subject_id !== null && (
          <Fact label={t("admin.content.subject")}>
            {detail.subject_name === null ? (
              t("admin.content.former")
            ) : (
              <Plain text={detail.subject_name} />
            )}
          </Fact>
        )}
        {detail.type === "listing" && detail.price_minor !== null && (
          <Fact label={t("admin.content.price")}>
            {formatPrice(detail.price_minor)}
            {detail.is_negotiable === true && ` (${t("admin.content.negotiable")})`}
          </Fact>
        )}
        {detail.type === "wanted" && (
          <Fact label={t("admin.content.budget")}>
            {detail.price_minor === null
              ? t("admin.content.noBudget")
              : formatMoney(detail.price_minor)}
            {detail.urgent === true && ` (${t("admin.content.urgent")})`}
          </Fact>
        )}
        {detail.category_label_ar !== null && (
          <Fact label={t("admin.content.category")}>{detail.category_label_ar}</Fact>
        )}
        {detail.condition !== null && (
          <Fact label={t("admin.content.condition")}>
            <ConditionChip condition={detail.condition} />
          </Fact>
        )}
        <Fact label={t("admin.content.published")}>
          <DateText value={detail.created_at} />
        </Fact>
      </dl>
      <p className={styles.body}>
        {detail.body === null ? (
          <span className={caseStyles.muted}>{t("admin.case.evidence.noComment")}</span>
        ) : (
          <Plain text={detail.body} />
        )}
      </p>
      {detail.type === "listing" && detail.images.length === 0 && (
        <p className={caseStyles.muted}>{t("admin.content.noImages")}</p>
      )}
      {detail.images.length > 0 && (
        <div className={styles.images} role="group" aria-label={t("admin.content.images")}>
          {detail.images.map((item, index) =>
            item.image === null ? (
              <EvidenceImage
                key={item.media_id}
                access={{ listing_id: detail.id }}
                mediaId={item.media_id}
                n={index + 1}
              />
            ) : (
              <a
                key={item.media_id}
                href={item.image.w1200}
                target="_blank"
                rel="noopener noreferrer"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className={styles.thumb}
                  src={item.image.w150}
                  alt={t("admin.content.image", { n: String(index + 1) })}
                  loading="lazy"
                />
              </a>
            ),
          )}
        </div>
      )}
    </section>
  );
}

export function ContentReports({ detail, now }: { detail: AdminContentDetail; now: Date }) {
  if (detail.reports.length === 0) return null;
  return (
    <section className={caseStyles.block} aria-labelledby="content-reports">
      <h2 id="content-reports" data-content-reports={detail.reports.length}>
        {t("admin.content.reports", { count: String(detail.reports.length) })}
      </h2>
      <ul className={adminStyles.rows}>
        {detail.reports.map((item) => (
          <li key={item.id}>
            <a href={routes.admin.report(item.id)} className={adminStyles.rowLink}>
              <span className={adminStyles.rowText}>
                <b>{t(`reports.reason.${item.reason}.label`)}</b>
                <span className={adminStyles.quiet}>{formatRelative(item.created_at, now)}</span>
              </span>
              <ChevronLeft size={18} aria-hidden="true" focusable="false" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ContentHistory({ detail }: { detail: AdminContentDetail }) {
  return (
    <section className={caseStyles.block} aria-labelledby="content-history">
      <h2 id="content-history">{t("admin.content.history")}</h2>
      {detail.history.length === 0 ? (
        <p className={caseStyles.muted}>{t("admin.content.noHistory")}</p>
      ) : (
        <ul className={accountStyles.items} data-content-history={detail.history.length}>
          {detail.history.map((item) => (
            <li key={item.id} className={accountStyles.item}>
              <p>
                <b>
                  {item.action === "unhide_content"
                    ? t("admin.content.action.unhide_content")
                    : t("admin.content.action.hide_content")}
                </b>{" "}
                <span className={adminStyles.quiet}>
                  <time dateTime={item.created_at} title={formatDateTime(item.created_at)}>
                    {formatDate(item.created_at)}
                  </time>
                  {item.reversed_at !== null &&
                    t("admin.cases.separator") +
                      t("admin.account.reversed", { date: formatDate(item.reversed_at) })}
                </span>
              </p>
              {/* The head already says it for the hiding in force. */}
              {item.notice_reason !== null && item.reversed_at !== null && (
                <p>
                  {t("admin.account.toldReason", {
                    reason: t(`reports.reason.${item.notice_reason}.label`),
                  })}
                </p>
              )}
              {item.own_report ? (
                <p className={caseStyles.muted}>{t("admin.account.ownReport")}</p>
              ) : (
                <p className={cx(caseStyles.muted, accountStyles.staffReason)}>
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
                      <a href={routes.admin.report(item.report_id)}>
                        {t("admin.account.openCase")}
                      </a>
                    </>
                  )}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
