// Task 4.7: the avatar (the initial fallback in its three sizes, with Arabic, Latin and emoji
// names) and the member summary of the listing and wanted pages (a new seller, with a college).
// The image state needs a public copy made by the worker, so the gallery shows the fallback only;
// E2E covers the image (tests/e2e/profile.spec.ts).
import { t } from "@souq/i18n";
import { MemberSummary } from "../../../components/profile/MemberSummary";
import { Avatar } from "../../../components/ui/Avatar";
import styles from "./page.module.css";

const sample = {
  id: "00000000-0000-4000-8000-000000000002",
  display_name: "عضو تجريبي",
  avatar: null,
  college: {
    id: "00000000-0000-4000-8000-000000000003",
    key: "fixture-1",
    label_ar: "كلية تجريبية 1",
    label_en: null,
  },
  joined_month: "2026-11",
  student_badge: false,
  rating: { count: 0, average: null },
};

// Owner review of 6.1 (item 1): an image that does not exist, to show the fallback.
const missing = {
  w150: "/dev/missing-avatar/w150.webp",
  w600: "/dev/missing-avatar/w600.webp",
  w1200: "/dev/missing-avatar/w1200.webp",
};

export function ProfileGallery() {
  return (
    <div className={styles.stack}>
      <p>{t("dev.profile.sizes")}</p>
      <div className={styles.row}>
        <Avatar name={sample.display_name} image={null} size="sm" />
        <Avatar name={sample.display_name} image={null} size="md" />
        <Avatar name={sample.display_name} image={null} size="lg" />
        <Avatar name={t("dev.profile.latinName")} image={null} size="md" />
        <Avatar name={t("dev.profile.emojiName")} image={null} size="md" />
      </div>
      <p>{t("dev.profile.broken")}</p>
      <div className={styles.row} data-testid="avatar-broken">
        <Avatar name={sample.display_name} image={missing} size="md" />
      </div>
      <p>{t("dev.profile.summary")}</p>
      <MemberSummary member={sample} />
      <MemberSummary member={{ ...sample, college: null }} showRating={false} />
    </div>
  );
}
