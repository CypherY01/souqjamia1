// Task 7.5 (DEC115 s): «راجع في الإدارة» in place of «أبلغ» for a staff member who may act on this
// content (pageModeratable decides). It only opens the panel, which asks for the password itself:
// nothing is done from a public page. No "use client".
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import styles from "./reports.module.css";

export function AdminReviewLink({
  type,
  id,
  accessibleName,
}: {
  type: "listing" | "wanted" | "review";
  id: string;
  /** A longer name for screen readers (a review: whose review). */
  accessibleName?: string;
}) {
  return (
    <Link
      href={routes.admin.contentItem(type, id)}
      className={styles.trigger}
      aria-label={accessibleName}
      prefetch={false}
      data-admin-review={type}
    >
      <ShieldCheck size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      {t("reports.button.admin")}
    </Link>
  );
}
