// /admin/reports/{id} (task 7.3, DEC112 k, w and y, owner edit 1): the case's content, rendered on
// the server: the report (reason, details, reporter), the member's account now (DEC113: a running
// suspension or ban shows so it is not repeated), the evidence captured with the report, the
// other reports on the same target, and the decision of a closed case. Member text always through
// SafeText without links; the reported message is marked by a frame and the words «المبلّغ عنها»
// (never color alone). No "use client".
import type { ReactNode } from "react";
import { isContentType } from "@souq/domain";
import { formatDateTime, formatMoney, formatPrice, t } from "@souq/i18n";
import type { AdminReportDetail, EvidenceItem } from "../../../lib/admin/reports";
import { routes } from "../../../lib/routes";
import { SafeText } from "../../text/SafeText";
import { Badge } from "../../ui/Badge";
import { DateTimeText } from "../../ui/Display";
import { AccountStateBadge } from "../AccountStateBadge";
import { EvidenceImage } from "./EvidenceImage";
import styles from "./reports.module.css";

function Plain({ text }: { text: string }) {
  return <SafeText text={text} newTabLabel={t("ui.newTab")} links={false} />;
}

function str(content: Record<string, unknown>, key: string): string | null {
  const value = content[key];
  return typeof value === "string" ? value : null;
}

function num(content: Record<string, unknown>, key: string): number | null {
  const value = content[key];
  return typeof value === "number" ? value : null;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The public page of the target, when it shows now (listing, request, member). */
function publicHref(detail: AdminReportDetail): string | null {
  if (detail.target_now !== "visible") return null;
  if (detail.target_type === "listing") return routes.listing(detail.target_id);
  if (detail.target_type === "wanted") return routes.wantedItem(detail.target_id);
  if (detail.target_type === "user") return routes.profile(detail.target_id);
  return null;
}

/** The account now: a running restriction and, beside it, a pending or final deletion (DEC114 k). */
export function AccountLine({ detail }: { detail: AdminReportDetail }) {
  if (detail.target_user_id === null) return null;
  const { account } = detail;
  return (
    <>
      {account.deletion_requested && (
        <p className={styles.accountLine}>{t("admin.case.account.deleted")}</p>
      )}
      {account.state === "banned" && (
        <p className={styles.accountLine} data-account-state="banned">
          {t("admin.case.account.banned")}
        </p>
      )}
      {account.state === "suspended" && account.suspended_until !== null && (
        <p className={styles.accountLine} data-account-state="suspended">
          {t("admin.case.account.suspended", { date: formatDateTime(account.suspended_until) })}
        </p>
      )}
    </>
  );
}

export function CaseReport({ detail }: { detail: AdminReportDetail }) {
  const href = publicHref(detail);
  return (
    <section className={styles.block} aria-labelledby="case-report">
      <h2 id="case-report">{t("admin.case.report")}</h2>
      <dl className={styles.facts}>
        <Fact label={t("admin.case.reason")}>{t(`reports.reason.${detail.reason}.label`)}</Fact>
        <Fact label={t("admin.case.details")}>
          {detail.details === null ? (
            <span className={styles.muted}>{t("admin.case.noDetails")}</span>
          ) : (
            <Plain text={detail.details} />
          )}
        </Fact>
        <Fact label={t("admin.case.reporter")}>
          {detail.reporter_name === null ? (
            t("admin.cases.noName")
          ) : (
            <bdi>{detail.reporter_name}</bdi>
          )}
        </Fact>
        <Fact label={t("admin.case.sentAt")}>
          <DateTimeText value={detail.created_at} />
        </Fact>
        {detail.target_user_id !== null && (
          <Fact label={t("admin.case.member")}>
            {detail.target_user_name === null ? (
              t("admin.cases.noName")
            ) : (
              <a href={routes.admin.account(detail.target_user_id)}>
                <bdi>{detail.target_user_name}</bdi>
              </a>
            )}{" "}
            <AccountStateBadge status={detail.account.state} />
          </Fact>
        )}
      </dl>
      {detail.target_user_staff && <p className={styles.note}>{t("admin.case.staffMember")}</p>}
      {href !== null && (
        <p>
          <a href={href}>
            {detail.target_type === "user" ? t("admin.case.openProfile") : t("admin.case.openPage")}
          </a>
        </p>
      )}
      {/* Task 7.5: the content now, with its hidings (a hidden one has no public page). */}
      {isContentType(detail.target_type) && (
        <p>
          <a href={routes.admin.contentItem(detail.target_type, detail.target_id)}>
            {t("admin.case.openContent")}
          </a>
        </p>
      )}
    </section>
  );
}

function senderText(detail: AdminReportDetail, item: EvidenceItem): string {
  if (str(item.content, "type") === "system") return t("admin.case.evidence.system");
  const sender = str(item.content, "sender_id");
  if (sender !== null && sender === detail.target_user_id) {
    return detail.target_user_name ?? t("admin.case.evidence.senderMember");
  }
  if (sender !== null && sender === detail.reporter_id) {
    return detail.reporter_name ?? t("admin.case.evidence.senderReporter");
  }
  return t("admin.case.evidence.senderOther");
}

function roleText(detail: AdminReportDetail, item: EvidenceItem): string | null {
  const sender = str(item.content, "sender_id");
  if (sender === null) return null;
  if (sender === detail.target_user_id) return t("admin.case.evidence.senderMember");
  if (sender === detail.reporter_id) return t("admin.case.evidence.senderReporter");
  return null;
}

function Images({ detail, ids }: { detail: AdminReportDetail; ids: string[] }) {
  if (ids.length === 0) return null;
  return (
    <div className={styles.evidenceImages}>
      {ids.map((id, index) => (
        <EvidenceImage key={id} access={{ report_id: detail.id }} mediaId={id} n={index + 1} />
      ))}
    </div>
  );
}

function MessageEvidence({ detail }: { detail: AdminReportDetail }) {
  return (
    <ol className={styles.thread}>
      {detail.evidence.map((item) => {
        const body = str(item.content, "body");
        const type = str(item.content, "type");
        const amount = num(item.content, "offer_amount_minor");
        const created = str(item.content, "created_at");
        const role = roleText(detail, item);
        return (
          <li
            key={item.id}
            className={item.is_reported ? styles.reportedMessage : styles.message}
            data-evidence-reported={item.is_reported ? "" : undefined}
          >
            <p className={styles.messageMeta}>
              <bdi className={styles.sender}>{senderText(detail, item)}</bdi>
              {role !== null && (
                <span className={styles.muted}>{t("admin.case.evidence.role", { role })}</span>
              )}
              {created !== null && (
                <span className={styles.muted}>
                  <DateTimeText value={created} />
                </span>
              )}
              {item.is_reported && (
                <Badge variant="urgent">{t("admin.case.evidence.reported")}</Badge>
              )}
            </p>
            {type === "offer" && amount !== null && (
              <p>{t("admin.case.evidence.offer", { amount: formatMoney(amount) })}</p>
            )}
            {type === "deal" && <p>{t("admin.case.evidence.deal")}</p>}
            {body !== null && (
              <p className={styles.messageBody}>
                <Plain text={body} />
              </p>
            )}
            <Images detail={detail} ids={item.media_ids} />
          </li>
        );
      })}
    </ol>
  );
}

function SnapshotEvidence({ detail, item }: { detail: AdminReportDetail; item: EvidenceItem }) {
  const content = item.content;
  const title = str(content, "title");
  const description = str(content, "description");
  if (detail.target_type === "listing" || detail.target_type === "wanted") {
    const price = num(content, detail.target_type === "listing" ? "price_minor" : "budget_minor");
    return (
      <div className={styles.snapshot}>
        {title !== null && (
          <p className={styles.snapshotTitle}>
            <Plain text={title} />
          </p>
        )}
        <p>
          {detail.target_type === "listing"
            ? price !== null && t("admin.case.evidence.price", { price: formatPrice(price) })
            : price === null
              ? t("admin.case.evidence.noBudget")
              : t("admin.case.evidence.budget", { price: formatMoney(price) })}
        </p>
        {description !== null && (
          <div>
            <p className={styles.muted}>{t("admin.case.evidence.description")}</p>
            <p className={styles.messageBody}>
              <Plain text={description} />
            </p>
          </div>
        )}
        <Images detail={detail} ids={item.media_ids} />
      </div>
    );
  }
  if (detail.target_type === "review") {
    const rating = num(content, "rating");
    const comment = str(content, "comment");
    return (
      <div className={styles.snapshot}>
        {rating !== null && (
          <p className={styles.snapshotTitle}>
            {t("admin.case.evidence.stars", { rating: String(rating) })}
          </p>
        )}
        <p className={styles.messageBody}>
          {comment === null ? t("admin.case.evidence.noComment") : <Plain text={comment} />}
        </p>
      </div>
    );
  }
  const name = str(content, "display_name");
  return (
    <div className={styles.snapshot}>
      {name !== null && (
        <p className={styles.snapshotTitle}>
          <Plain text={t("admin.case.evidence.displayName", { name })} />
        </p>
      )}
      <Images detail={detail} ids={item.media_ids} />
    </div>
  );
}

export function CaseEvidence({ detail }: { detail: AdminReportDetail }) {
  const first = detail.evidence[0];
  const thread = detail.target_type === "message" || detail.target_type === "conversation";
  const hasImages = detail.evidence.some((item) => item.media_ids.length > 0);
  return (
    <section className={styles.block} aria-labelledby="case-evidence" data-case-evidence="">
      <h2 id="case-evidence">{t("admin.case.evidence.title")}</h2>
      {first === undefined ? (
        <p className={styles.muted}>{t("admin.case.evidence.empty")}</p>
      ) : (
        <>
          <p className={styles.muted}>{t("admin.case.evidence.intro")}</p>
          <p className={styles.muted}>
            {t("admin.case.evidence.capturedAt", { date: formatDateTime(first.captured_at) })}
          </p>
          {hasImages && <p className={styles.muted}>{t("admin.case.evidence.imageHint")}</p>}
          {thread ? (
            <MessageEvidence detail={detail} />
          ) : (
            <SnapshotEvidence detail={detail} item={first} />
          )}
        </>
      )}
      {detail.target_now !== null && (
        <p className={styles.nowLine} data-target-now={detail.target_now}>
          {t("admin.case.now.label")}{" "}
          {detail.target_type === "user" && detail.target_now === "unavailable"
            ? t("admin.case.now.unavailableUser")
            : t(`admin.case.now.${detail.target_now}`)}
        </p>
      )}
    </section>
  );
}

export function CaseRelated({ detail }: { detail: AdminReportDetail }) {
  return (
    <section className={styles.block} aria-labelledby="case-related">
      <h2 id="case-related">{t("admin.case.related")}</h2>
      {detail.related.length === 0 ? (
        <p className={styles.muted}>{t("admin.case.relatedEmpty")}</p>
      ) : (
        <ul className={styles.related}>
          {detail.related.map((item) => (
            <li key={item.id}>
              <a href={routes.admin.report(item.id)}>{t(`reports.reason.${item.reason}.label`)}</a>{" "}
              <span className={styles.muted}>
                <DateTimeText value={item.created_at} />
              </span>{" "}
              <Badge variant="neutral">{t(`admin.cases.status.${item.status}`)}</Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A closed case: the decision instead of the decision panel (DEC112 y). */
export function CaseDecided({ detail }: { detail: AdminReportDetail }) {
  if (detail.decision === null) return null;
  return (
    <section className={styles.decided} aria-labelledby="case-decided" data-case-decided="">
      <h2 id="case-decided">{t("admin.case.decided.title")}</h2>
      <dl className={styles.facts}>
        <Fact label={t("admin.case.decided.decision")}>
          {t(`admin.decision.options.${detail.decision}`)}
        </Fact>
        {detail.notice_reason !== null && (
          <Fact label={t("admin.case.decided.notice")}>
            {t(`reports.reason.${detail.notice_reason}.label`)}
          </Fact>
        )}
        {detail.decision_reason !== null && (
          <Fact label={t("admin.case.decided.reason")}>
            <Plain text={detail.decision_reason} />
          </Fact>
        )}
        <Fact label={t("admin.case.decided.by")}>
          {detail.decided_by_name === null ? (
            t("admin.cases.noName")
          ) : (
            <bdi>{detail.decided_by_name}</bdi>
          )}
        </Fact>
        {detail.closed_at !== null && (
          <Fact label={t("admin.case.decided.at")}>
            <DateTimeText value={detail.closed_at} />
          </Fact>
        )}
      </dl>
    </section>
  );
}
