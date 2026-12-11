// Task 5.1 (FR32): the state of a conversation before its first message. DEC103 (task m2, one
// explanation or none): one small line at the top of the messages instead of the box: the
// messages are private, and payment and handover happen outside the site (no meetups since
// DEC96). No "use client".
import { MessageCircle } from "lucide-react";
import { t } from "@souq/i18n";
import styles from "./conversations.module.css";

export function NewConversation() {
  return (
    <p className={styles.welcome}>
      <MessageCircle size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      <span>
        <strong>{t("conversations.conversation.welcome.title")}</strong>
        {t("ui.dot")}
        {t("conversations.conversation.welcome.line")}
      </span>
    </p>
  );
}
