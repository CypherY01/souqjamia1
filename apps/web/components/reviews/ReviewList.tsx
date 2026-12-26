// Task 6.2 (FR14, FR47, TC80, DEC108 b, d, e): the public reviews of a profile, newest first.
// The author per DEC108 d: a visible member's name links to their profile with their picture; a
// hidden one (suspended, banned, awaiting deletion) has the name only; a deleted account is
// «عضو سابق». The subject's role («كبائع» or «كمشترٍ»), the stars and the comment as plain text
// without links (DEC108 e, SafeText). No "use client": the server renders it.
import Link from "next/link";
import { t } from "@souq/i18n";
import type { PublicReview } from "../../lib/reviews/reviews";
import { routes } from "../../lib/routes";
import { SafeText } from "../text/SafeText";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { DateText } from "../ui/Display";
import { AdminReviewLink } from "../reports/AdminReviewLink";
import { ReportButton } from "../reports/ReportButton";
import type { FavoriteMode } from "../../lib/favorites/mode";
import { RatingStars } from "./RatingStars";
import styles from "./reviews.module.css";

function Author({ review }: { review: PublicReview }) {
  const { author } = review;
  if (author.state === "deleted" || author.display_name === null) {
    return <p className={styles.author}>{t("reviews.author.deleted")}</p>;
  }
  const name = <SafeText text={author.display_name} newTabLabel={t("ui.newTab")} links={false} />;
  if (author.state === "hidden" || author.id === null) {
    return <p className={styles.author}>{name}</p>;
  }
  return (
    <p className={styles.author}>
      <Link className={styles.authorLink} href={routes.profile(author.id)}>
        {name}
      </Link>
    </p>
  );
}

function reviewName(review: PublicReview): string {
  return review.author.state === "deleted" || review.author.display_name === null
    ? t("reviews.author.deleted")
    : review.author.display_name;
}

function reviewReportName(review: PublicReview): string {
  return review.author.state === "deleted" || review.author.display_name === null
    ? t("reports.button.reviewFormer")
    : t("reports.button.reviewName", { name: review.author.display_name });
}

/** Task 7.2 (DEC110 k): «أبلغ» in each review's footer, never on the reader's own review. */
export interface ReviewReport {
  mode: FavoriteMode;
  viewerId: string | null;
  returnTo: string;
  /** Task 7.5 (DEC115 s): the reviews a staff reader opens in the panel instead. */
  moderatable?: ReadonlySet<string>;
}

export function ReviewList({
  reviews,
  report,
}: {
  reviews: readonly PublicReview[];
  report?: ReviewReport;
}) {
  return (
    <ul className={styles.list}>
      {reviews.map((review) => (
        <li key={review.id} className={styles.item} data-review-author={review.author.state}>
          <div className={styles.itemHead}>
            {review.author.state === "visible" && review.author.display_name !== null && (
              <Avatar
                name={review.author.display_name}
                image={review.author.avatar}
                size="sm"
                decorative
              />
            )}
            <Author review={review} />
            <Badge variant="neutral">{t(`reviews.role.${review.subject_role}`)}</Badge>
          </div>
          <RatingStars rating={review.rating} />
          {review.comment !== null && (
            <p className={styles.comment}>
              <SafeText text={review.comment} newTabLabel={t("ui.newTab")} links={false} />
            </p>
          )}
          <div className={styles.itemFoot}>
            <p className={styles.muted}>
              <DateText value={review.created_at} />
            </p>
            {report?.moderatable?.has(review.id) === true && (
              <AdminReviewLink
                type="review"
                id={review.id}
                accessibleName={t("reports.button.adminOf", { name: reviewName(review) })}
              />
            )}
            {report !== undefined &&
              report.moderatable?.has(review.id) !== true &&
              (review.author.id === null || review.author.id !== report.viewerId) && (
                <ReportButton
                  targetType="review"
                  targetId={review.id}
                  mode={report.mode}
                  returnTo={report.returnTo}
                  accessibleName={reviewReportName(review)}
                />
              )}
          </div>
        </li>
      ))}
    </ul>
  );
}
