"use client";
// Task 5.4 (API115, DEC92): the header's unread notifications. The server renders the number
// (no JavaScript needed); an event or a join of the member's channel replaces it with a new count.
import { useSyncExternalStore } from "react";
import { formatNumber, t } from "@souq/i18n";
import { subscribeUnreadCount, unreadCount } from "../../lib/client/unread-count";
import styles from "../layout/SiteHeader.module.css";

export function NotificationCount({ initial }: { initial: number }) {
  const read = useSyncExternalStore(subscribeUnreadCount, unreadCount, () => null);
  const unread = read ?? initial;
  if (unread <= 0) return null;
  return (
    <span className={styles.count}>
      {/* The number is visible; the full phrase is for screen readers. */}
      <span aria-hidden="true">{formatNumber(unread)}</span>
      <span className="visually-hidden">
        {t("layout.header.member.unread", { count: formatNumber(unread) })}
      </span>
    </span>
  );
}
