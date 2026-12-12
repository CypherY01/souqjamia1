// Task 5.1 (FR30, DEC89): the inbox's rows, latest activity first. Each row is one link to the
// conversation: the other party's avatar or initial and name (DEC89: no avatar while they are
// hidden), the context's kind, title and status as text, the time of the last activity, the
// member's role, and the unread count as a number with words (never color alone). Task 5.2
// (DEC90): the last message's preview, with «أنت:» when the reader wrote it, and the current
// conversation marked (aria-current) when the list is beside it. Item ي (task m1): a preview for
// every message type (inboxPreview), «لا رسائل بعد» only at last_seq 0. No "use client": the
// server renders it.
import Link from "next/link";
import { stripBidiControls } from "@souq/domain";
import { formatMoney, formatNumber, t } from "@souq/i18n";
import type { ConversationSummary } from "../../lib/conversations/conversations";
import { routes } from "../../lib/routes";
import { SafeText } from "../text/SafeText";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { RelativeDate } from "../ui/Display";
import { contextStatusText } from "./ContextCard";
import { imageCountText } from "./imageCount";
import { inboxPreview, type InboxPreview } from "./inboxPreview";
import styles from "./conversations.module.css";

function previewText(preview: InboxPreview, newTab: string) {
  switch (preview.kind) {
    case "offer":
      // DEC93 h: «عرض سعر: 350 ريال» (the inbox is private to the two parties).
      return <bdi>{t("offers.inbox.preview", { amount: formatMoney(preview.amount) })}</bdi>;
    case "text":
      return <SafeText text={preview.text} newTabLabel={newTab} links={false} />;
    case "images":
      return imageCountText(preview.count);
    case "system":
      return t("conversations.inbox.systemMessage");
    case "deal":
      return t("deals.inbox.preview");
    case "message":
      return t("conversations.inbox.message");
    case "none":
      return t("conversations.inbox.noMessages");
  }
}

function previewOf(item: ConversationSummary) {
  const newTab = t("ui.newTab");
  const preview = inboxPreview(item);
  if (preview.kind === "none") return previewText(preview, newTab);
  return (
    <>
      {item.last_message_mine && <>{t("conversations.inbox.you")} </>}
      {previewText(preview, newTab)}
    </>
  );
}

export function ConversationList({
  items,
  now,
  currentId,
}: {
  items: ConversationSummary[];
  now: Date;
  /** The conversation open beside the list (task 5.2). */
  currentId?: string;
}) {
  const newTab = t("ui.newTab");
  return (
    <ul className={styles.list}>
      {items.map((item) => (
        <li
          key={item.id}
          className={item.id === currentId ? [styles.row, styles.current].join(" ") : styles.row}
        >
          <Avatar
            name={item.other_party.display_name}
            image={item.other_party.avatar}
            size="sm"
            decorative
          />
          <div className={styles.rowBody}>
            <p className={styles.rowName}>
              <Link
                className={styles.rowLink}
                href={routes.conversation(item.id)}
                aria-current={item.id === currentId ? "page" : undefined}
                aria-label={t("conversations.inbox.openName", {
                  name: stripBidiControls(item.other_party.display_name),
                  title: stripBidiControls(item.context.title),
                })}
              >
                <SafeText text={item.other_party.display_name} newTabLabel={newTab} links={false} />
              </Link>
            </p>
            <p className={styles.rowContext}>
              {item.context.type === "listing"
                ? t("conversations.inbox.aboutListing")
                : t("conversations.inbox.aboutWanted")}{" "}
              <SafeText text={item.context.title} newTabLabel={newTab} links={false} />
            </p>
            <p className={styles.rowMeta}>
              <Badge variant="neutral">{contextStatusText(item.context)}</Badge>
              <span>{t(`conversations.inbox.role.${item.role}`)}</span>
              <span>
                <RelativeDate value={item.last_activity_at} now={now} />
              </span>
            </p>
            <p className={styles.rowPreview}>{previewOf(item)}</p>
          </div>
          {item.unread_count > 0 && (
            <span className={styles.unread}>
              {t("conversations.inbox.unread", { count: formatNumber(item.unread_count) })}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
