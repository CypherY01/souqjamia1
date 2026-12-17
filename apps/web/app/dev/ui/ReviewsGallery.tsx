// Task 6.2 (DEC108): the review components in every state: the stars 1 to 5, the rating summary
// (a new member, an average), the form (preview, no request), and the list with the three author
// states of DEC108 d (a visible member with a link, a hidden one with the name only, «عضو سابق»),
// both roles and a review without a comment.
import { t } from "@souq/i18n";
import { RatingStars, RatingSummary } from "../../../components/reviews/RatingStars";
import { ReviewForm } from "../../../components/reviews/ReviewForm";
import { ReviewList } from "../../../components/reviews/ReviewList";
import type { PublicReview } from "../../../lib/reviews/reviews";
import styles from "./page.module.css";

const base: PublicReview = {
  id: "00000000-0000-4000-8000-0000000000a1",
  deal_id: "00000000-0000-4000-8000-0000000000b1",
  author: {
    state: "visible",
    id: "00000000-0000-4000-8000-000000000002",
    display_name: "عضو تجريبي",
    avatar: null,
  },
  subject_role: "seller",
  rating: 5,
  comment: "تعامل ممتاز، والسلعة كما في الوصف.",
  created_at: "2026-12-10T09:00:00.000Z",
};

const reviews: PublicReview[] = [
  base,
  {
    ...base,
    id: "00000000-0000-4000-8000-0000000000a2",
    author: { state: "hidden", id: null, display_name: "عضو موقوف", avatar: null },
    subject_role: "buyer",
    rating: 3,
    comment: null,
  },
  {
    ...base,
    id: "00000000-0000-4000-8000-0000000000a3",
    author: { state: "deleted", id: null, display_name: null, avatar: null },
    rating: 4,
    comment: "وصل في الموعد.",
  },
];

export function ReviewsGallery() {
  return (
    <div className={styles.stack}>
      <p>{t("dev.reviews.stars")}</p>
      <div className={styles.row}>
        {[1, 2, 3, 4, 5].map((value) => (
          <RatingStars key={value} rating={value} />
        ))}
      </div>
      <p>{t("dev.reviews.summary")}</p>
      <RatingSummary rating={{ count: 0, average: null }} />
      <RatingSummary rating={{ count: 12, average: 4.5 }} />
      <p>{t("dev.reviews.form")}</p>
      <ReviewForm dealId={base.deal_id} deadline="2027-01-09T09:00:00.000Z" preview />
      <ReviewForm dealId={base.deal_id} deadline="2027-01-09T09:00:00.000Z" otherReviewed preview />
      <p>{t("dev.reviews.list")}</p>
      <ReviewList reviews={reviews} />
    </div>
  );
}
