// Task 4.7 (FR14, UC04, owner item i): the seller of a listing or the requester of a wanted
// request: the avatar or initial, the name as the link to the public profile, the student badge
// (7.6), the college, the join month and «بائع جديد» while there is no visible review (TC05);
// task 6.2 adds the rating (average and count, DEC108 b).
// Task 5.1 (DEC89): the other party of a conversation; while their profile is hidden, the name
// without a link (linked false). No "use client": the server renders it.
import Link from "next/link";
import { formatMonth, t } from "@souq/i18n";
import type { PublicProfile } from "../../lib/listings/public";
import { routes } from "../../lib/routes";
import { SafeText } from "../text/SafeText";
import { Avatar } from "../ui/Avatar";
import { RatingSummary } from "../reviews/RatingStars";
import { StudentBadge } from "../ui/Badge";
import styles from "./profile.module.css";

interface MemberSummaryProps {
  /** A conversation's party has no rating (task 5.1): leave showRating false. */
  member: Omit<PublicProfile, "rating"> & { rating?: PublicProfile["rating"] };
  /** «بائع جديد» belongs to a seller; a requester's summary leaves it out. */
  showRating?: boolean;
  /** False: the name without the profile link (DEC89, a hidden party). */
  linked?: boolean;
}

export function MemberSummary({ member, showRating = true, linked = true }: MemberSummaryProps) {
  const name = <SafeText text={member.display_name} newTabLabel={t("ui.newTab")} links={false} />;
  return (
    <div className={styles.summary}>
      <Avatar name={member.display_name} image={member.avatar} size="md" decorative />
      <div className={styles.summaryBody}>
        <p className={styles.summaryName}>
          {linked ? (
            <Link className={styles.nameLink} href={routes.profile(member.id)}>
              {name}
            </Link>
          ) : (
            name
          )}
        </p>
        {member.student_badge && <StudentBadge info />}
        {member.college !== null && <p className={styles.meta}>{member.college.label_ar}</p>}
        <p className={styles.meta}>
          {t("profile.member.joined")} <bdi>{formatMonth(member.joined_month)}</bdi>
        </p>
        {/* Task 6.2 (FR14, TC80, DEC108 b): the average and count, «بائع جديد» for a seller
            without a shown review; a requester shows the rating once one exists. */}
        {member.rating !== undefined && (
          <RatingSummary rating={member.rating} newLabel={showRating} />
        )}
      </div>
    </div>
  );
}
