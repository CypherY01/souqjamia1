// Task 7.5 (DEC115 r): before hiding a listing or a request that has a pending deal: hiding leaves
// the deal, a suspension cancels it (DEC39), so the member's page is one press away. That there
// is a deal, and nothing of it: no buyer, price or conversation. No "use client".
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import styles from "./reports/reports.module.css";

export function PendingDealNote({ memberId }: { memberId: string }) {
  return (
    <p className={styles.accountLine} data-pending-deal="">
      {t("admin.decision.pendingDeal")}{" "}
      <a href={routes.admin.account(memberId)}>{t("admin.decision.pendingDealLink")}</a>
    </p>
  );
}
