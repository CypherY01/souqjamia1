// DEC103 (task m2): the list pane of the messages frame, on /messages and, from 1024px, beside a
// conversation. Its head is the title with the incoming unread count, then the search (a GET form
// that works without JavaScript, task 5.1); the list or its state comes as children. No
// "use client": the server renders it.
import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { formatNumber, t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import styles from "./conversations.module.css";

interface InboxPanelProps {
  /** Incoming unread messages (FR30), or null when the read failed. */
  unreadTotal: number | null;
  /** The conversations (FR30), or null when unknown. */
  conversationCount: number | null;
  q: string | null;
  /** The heading level: 1 on /messages, 2 beside a conversation. */
  headingLevel: 1 | 2;
  /** Distinct ids when the panel is beside a conversation. */
  idPrefix?: string;
  children: ReactNode;
}

export function InboxPanel({
  unreadTotal,
  conversationCount,
  q,
  headingLevel,
  idPrefix = "inbox",
  children,
}: InboxPanelProps) {
  const Heading = `h${String(headingLevel)}` as "h1" | "h2";
  const titleId = `${idPrefix}-title`;
  const searchId = `${idPrefix}-q`;
  return (
    <section className={styles.listPane} aria-labelledby={titleId}>
      <div className={styles.listHead}>
        <div className={styles.listTitleRow}>
          <Heading id={titleId} className={styles.listTitle}>
            {t("conversations.inbox.listTitle")}
          </Heading>
          {conversationCount !== null && (
            <span className="visually-hidden">
              {t("conversations.inbox.conversationCount", {
                count: formatNumber(conversationCount),
              })}
            </span>
          )}
          {unreadTotal !== null && (
            <span className={unreadTotal > 0 ? styles.unreadTotal : undefined}>
              {unreadTotal > 0 && <span aria-hidden="true">{formatNumber(unreadTotal)}</span>}
              <span className="visually-hidden">
                {t("conversations.inbox.unreadTotal", { count: formatNumber(unreadTotal) })}
              </span>
            </span>
          )}
        </div>
        <form role="search" action={routes.messages} method="get" className={styles.search}>
          <label htmlFor={searchId} className="visually-hidden">
            {t("conversations.inbox.searchLabel")}
          </label>
          <input
            id={searchId}
            name="q"
            type="search"
            defaultValue={q ?? ""}
            maxLength={400}
            placeholder={t("conversations.inbox.searchPlaceholder")}
          />
          <button type="submit" className={styles.searchButton}>
            <Search size={18} strokeWidth={1.75} aria-hidden="true" focusable="false" />
            <span className="visually-hidden">{t("conversations.inbox.searchSubmit")}</span>
          </button>
        </form>
      </div>
      <div className={styles.listBody} data-list-scroll="">
        {children}
      </div>
    </section>
  );
}
