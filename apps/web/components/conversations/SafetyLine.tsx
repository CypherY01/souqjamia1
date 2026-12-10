// DEC96 (task m1 item a): meetups left Phase 1, so the safety advice is one small muted line on
// the conversation page only (owner answer a3), in place of the meetup safety lines of DEC94 k
// and the notice that was on the listing, wanted and /sell pages.
import { t } from "@souq/i18n";
import styles from "./conversations.module.css";

export function SafetyLine() {
  return <p className={styles.safety}>{t("conversations.safety")}</p>;
}
