// Task 4.7 (FR14, UC04, owner item i): the seller of a listing or the requester of a wanted
// request: the avatar or initial, the name as the link to the public profile, the student badge
// (7.6), the college, the join month and «بائع جديد» while there is no visible review (TC05).
// No "use client": the server renders it.
import Link from "next/link";
import { formatMonth, t } from "@souq/i18n";
import type { PublicProfile } from "../../lib/listings/public";
import { routes } from "../../lib/routes";
import { SafeText } from "../text/SafeText";
import { Avatar } from "../ui/Avatar";
import { StudentBadge } from "../ui/Badge";
import styles from "./profile.module.css";

interface MemberSummaryProps {
  member: PublicProfile;
  /** «بائع جديد» belongs to a seller; a requester's summary leaves it out. */
  showRating?: boolean;
}

export function MemberSummary({ member, showRating = true }: MemberSummaryProps) {
  return (
    <div className={styles.summary}>
      <Avatar name={member.display_name} image={member.avatar} size="md" decorative />
      <div className={styles.summaryBody}>
        <p className={styles.summaryName}>
          <Link className={styles.nameLink} href={routes.profile(member.id)}>
            <SafeText text={member.display_name} newTabLabel={t("ui.newTab")} links={false} />
          </Link>
        </p>
        {member.student_badge && <StudentBadge withHint />}
        {member.college !== null && <p className={styles.meta}>{member.college.label_ar}</p>}
        <p className={styles.meta}>
          {t("profile.member.joined")} <bdi>{formatMonth(member.joined_month)}</bdi>
        </p>
        {showRating && member.rating.count === 0 && (
          <p className={styles.newSeller}>{t("profile.member.newSeller")}</p>
        )}
      </div>
    </div>
  );
}
