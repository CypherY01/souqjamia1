// Task 6.2 (FR14, FR47, DEC108 b): stars from 1 to 5 with their number in words next to them
// («4 من 5»): the icons are decorative, the text carries the meaning (never the color alone).
// No "use client": the server renders it.
import { Star } from "lucide-react";
import { formatNumber, formatRating, t } from "@souq/i18n";
import styles from "./reviews.module.css";

export function RatingStars({ rating }: { rating: number }) {
  return (
    <span className={styles.stars}>
      <span className={styles.starIcons} aria-hidden="true">
        {[1, 2, 3, 4, 5].map((value) => (
          <Star
            key={value}
            size={16}
            strokeWidth={2}
            fill={value <= rating ? "currentColor" : "none"}
          />
        ))}
      </span>
      <span className={styles.starText}>{t("reviews.stars", { rating: String(rating) })}</span>
    </span>
  );
}

/**
 * FR14, TC05, DEC108 b: the member's rating next to their name: the average with one decimal and
 * the count, or «بائع جديد» while no review is shown.
 */
export function RatingSummary({
  rating,
  newLabel = true,
}: {
  rating: { count: number; average: number | null };
  /** False: nothing while there is no review (a requester's summary). */
  newLabel?: boolean;
}) {
  if (rating.count === 0 || rating.average === null) {
    return newLabel ? <p className={styles.newMember}>{t("profile.member.newSeller")}</p> : null;
  }
  return (
    <p className={styles.summary}>
      <span className={styles.stars}>
        <Star size={16} strokeWidth={2} fill="currentColor" aria-hidden="true" />
        <span className={styles.starText}>
          {t("reviews.average", { average: formatRating(rating.average) })}
        </span>
      </span>
      <span className={styles.muted}>
        {t("reviews.count", { count: formatNumber(rating.count) })}
      </span>
    </p>
  );
}
