// /account/deals/{id} «البيعة» (task 6.2, plan/screens.md, FR47, API068, API071, DEC108): one deal
// of the member, read on the server (API068, app.deal_detail and app.deal_reviews_for), with:
//  - the context, the other party (no link or picture when hidden, DEC89), the state in words,
//    and the conversation's link (confirm and cancel stay in the conversation, task 6.1);
//  - «تقييمك»: the form while the member can review (completed, within 30 days, not yet), or the
//    member's own review with «يظهر بعد تقييم الطرف الآخر، أو في …» until it shows (DEC108 a);
//  - «تقييم الطرف الآخر»: that one arrived, its content once the member reviewed or 14 days passed,
//    then «أبلغ» on it (task 7.2, DEC110 k).
// A third party or an unknown id sees the same «البيعة غير متاحة» (API068's 404). A member who
// cannot write yet sees why. Distinct states: the deal, not found, a failed read with a retry; the
// loading state is the account's loading.tsx.
import type { Metadata } from "next";
import { dealBadge, type enums } from "@souq/domain";
import { formatDate, formatDateTime, t } from "@souq/i18n";
import { MemberSummary } from "../../../../components/profile/MemberSummary";
import { isolatedContact } from "../../../../components/moderation/HiddenNotice";
import { AdminReviewLink } from "../../../../components/reports/AdminReviewLink";
import { ReportButton } from "../../../../components/reports/ReportButton";
import { RatingStars } from "../../../../components/reviews/RatingStars";
import { ReviewForm } from "../../../../components/reviews/ReviewForm";
import reviewStyles from "../../../../components/reviews/reviews.module.css";
import { SafeText } from "../../../../components/text/SafeText";
import { Alert } from "../../../../components/ui/Alert";
import { Badge } from "../../../../components/ui/Badge";
import { LinkButton } from "../../../../components/ui/Button";
import { ErrorState } from "../../../../components/ui/States";
import offerStyles from "../../../../components/conversations/offers.module.css";
import styles from "../../../../components/wanted/wanted.module.css";
import { pageModeratable } from "../../../../lib/admin/content-pages";
import { memberDenial } from "../../../../lib/auth/guards";
import { requireMemberPage } from "../../../../lib/auth/page";
import type { Deal } from "../../../../lib/deals/deals";
import { loadDealPage } from "../../../../lib/deals/pages";
import { serverEnv } from "../../../../lib/env";
import { routes } from "../../../../lib/routes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("reviews.deal.title") };

/** DEC115 t: the reason its author was told, and the contact address. */
function hiddenReviewText(reason: enums.ReportReason | null): string {
  const contact = isolatedContact(serverEnv().CONTACT_EMAIL);
  return reason === null
    ? t("reviews.mine.hiddenNoReason", { contact })
    : t("reviews.mine.hidden", { reason: t(`reports.reason.${reason}.label`), contact });
}

function MyReviewSection({ deal }: { deal: Deal }) {
  const newTab = t("ui.newTab");
  const mine = deal.my_review;
  if (mine !== null) {
    return (
      <section className={reviewStyles.section} aria-labelledby="my-review" data-my-review="">
        <h2 id="my-review">{t("reviews.mine.title")}</h2>
        {mine.hidden && (
          <p>
            <Badge variant="urgent">{t("reviews.mine.hiddenBadge")}</Badge>
          </p>
        )}
        <RatingStars rating={mine.rating} />
        {mine.comment !== null && (
          <p className={reviewStyles.comment}>
            <SafeText text={mine.comment} newTabLabel={newTab} links={false} />
          </p>
        )}
        <p className={reviewStyles.muted} data-review-shown={mine.shown ? "true" : "false"}>
          {mine.hidden
            ? hiddenReviewText(mine.hidden_reason)
            : mine.shown
              ? t("reviews.mine.shown")
              : t("reviews.mine.pending", { date: formatDate(mine.shows_at) })}
        </p>
      </section>
    );
  }
  if (deal.capabilities.can_review && deal.capabilities.review_deadline !== null) {
    return (
      <section className={reviewStyles.section}>
        <ReviewForm
          dealId={deal.id}
          deadline={deal.capabilities.review_deadline}
          otherReviewed={deal.received_review !== null}
        />
      </section>
    );
  }
  if (deal.status !== "completed")
    return <p className={reviewStyles.muted}>{t("reviews.notCompleted")}</p>;
  return <p className={reviewStyles.muted}>{t("reviews.closed")}</p>;
}

function ReceivedSection({ deal, moderatable }: { deal: Deal; moderatable: boolean }) {
  if (deal.status !== "completed") return null;
  const received = deal.received_review;
  const newTab = t("ui.newTab");
  return (
    <section
      className={reviewStyles.section}
      aria-labelledby="received-review"
      data-received-review=""
    >
      <h2 id="received-review">{t("reviews.received.title")}</h2>
      {received === null && <p className={reviewStyles.muted}>{t("reviews.received.none")}</p>}
      {/* Task 7.5 (DEC115 t): hidden by moderation: no stars, no comment, no reason. */}
      {received?.hidden === true && <p data-review-hidden="">{t("reviews.received.hidden")}</p>}
      {received !== null && !received.hidden && (!received.shown || received.rating === null) && (
        <p>{t("reviews.received.waiting", { date: formatDate(received.shows_at) })}</p>
      )}
      {received?.shown === true && received.rating !== null && (
        <>
          <RatingStars rating={received.rating} />
          {received.comment !== null && (
            <p className={reviewStyles.comment}>
              <SafeText text={received.comment} newTabLabel={newTab} links={false} />
            </p>
          )}
          {/* Task 7.2 (DEC110 k): «أبلغ» on the received review once shown. */}
          {received.id !== null &&
            (moderatable ? (
              <AdminReviewLink
                type="review"
                id={received.id}
                accessibleName={t("reports.button.adminOf", {
                  name: deal.other_party.display_name,
                })}
              />
            ) : (
              <ReportButton
                targetType="review"
                targetId={received.id}
                mode="member"
                returnTo={routes.account.deal(deal.id)}
                accessibleName={t("reports.button.reviewName", {
                  name: deal.other_party.display_name,
                })}
              />
            ))}
        </>
      )}
    </section>
  );
}

export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireMemberPage(routes.account.deal(id));
  const back = (
    <p>
      <LinkButton href={routes.account.deals} variant="ghost">
        {t("reviews.deal.back")}
      </LinkButton>
    </p>
  );
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={styles.narrow}>
        <h1>{t("reviews.deal.title")}</h1>
        <Alert variant="warning" title={t(`wanted.blocked.${denial}.title`)}>
          <p>
            {denial === "TERMS_NOT_ACKNOWLEDGED"
              ? t("wanted.blocked.TERMS_NOT_ACKNOWLEDGED.body")
              : t("reviews.error.account")}
          </p>
        </Alert>
        <p>
          <LinkButton href={routes.account.home}>{t("wanted.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const result = await loadDealPage(auth, id);
  if (result.kind === "not_found") {
    return (
      <div className={styles.narrow}>
        {back}
        <ErrorState
          headingLevel={1}
          title={t("reviews.deal.notFoundTitle")}
          body={t("reviews.deal.notFoundBody")}
          action={
            <LinkButton href={routes.account.deals} variant="secondary">
              {t("reviews.deal.back")}
            </LinkButton>
          }
        />
      </div>
    );
  }
  if (result.kind === "failed") {
    return (
      <div className={styles.narrow}>
        {back}
        <ErrorState
          headingLevel={1}
          title={t("reviews.deal.errorTitle")}
          body={t("reviews.deal.errorBody")}
          action={
            <LinkButton href={routes.account.deal(id)} variant="secondary">
              {t("reviews.deal.retry")}
            </LinkButton>
          }
        />
      </div>
    );
  }

  const { deal } = result;
  const newTab = t("ui.newTab");
  const badge = dealBadge(deal.status, deal.cancel_reason);
  const receivedId = deal.received_review?.id ?? null;
  return (
    <div className={styles.narrow}>
      {back}
      <h1>{t("reviews.deal.title")}</h1>
      <div className={offerStyles.card} data-deal-status={badge}>
        <div className={offerStyles.head}>
          <p className={offerStyles.title}>
            <SafeText text={deal.context.title} newTabLabel={newTab} links={false} />
          </p>
          <Badge variant="neutral">{t(`deals.card.status.${badge}`)}</Badge>
        </div>
        <p className={offerStyles.muted}>
          {deal.role === "seller" ? t("deals.mine.asSeller") : t("deals.mine.asBuyer")}
        </p>
        <MemberSummary member={deal.other_party} linked={deal.other_party_available} />
        {/* Owner review of 6.2 (item 1): the same two times as «صفقاتي», each with its label. */}
        <p className={offerStyles.muted}>
          {t("deals.mine.recordedAt", { date: formatDateTime(deal.created_at) })}
          {deal.completed_at !== null && (
            <>
              <br />
              {t("deals.mine.confirmedAt", { date: formatDateTime(deal.completed_at) })}
            </>
          )}
        </p>
        {/* DEC119 d: no button once the conversation's messages are deleted. */}
        {deal.conversation_available && (
          <p>
            <LinkButton href={routes.conversation(deal.conversation_id)} variant="secondary">
              {t("reviews.deal.open")}
            </LinkButton>
          </p>
        )}
      </div>
      <MyReviewSection deal={deal} />
      <ReceivedSection
        deal={deal}
        moderatable={
          receivedId !== null && (await pageModeratable("review", [receivedId])).has(receivedId)
        }
      />
    </div>
  );
}
