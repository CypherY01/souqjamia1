// Task 5.1 (FR32): the state of a conversation before its first message: how messages, price
// offers and meetups work here, and that payment and handover happen outside the site, and (task
// 5.2, DEC90) a fixed safety line: no link or phone number is filtered. No "use client".
import { t } from "@souq/i18n";
import styles from "./conversations.module.css";

export function NewConversation() {
  return (
    <section className={styles.welcome} aria-labelledby="new-conversation-title">
      <h2 id="new-conversation-title">{t("conversations.conversation.welcome.title")}</h2>
      <p>{t("conversations.conversation.welcome.messages")}</p>
      <p>{t("conversations.conversation.welcome.offers")}</p>
      <p>{t("conversations.conversation.welcome.meetup")}</p>
      <p className={styles.payment}>{t("conversations.conversation.welcome.payment")}</p>
      <p>{t("conversations.conversation.welcome.safety")}</p>
    </section>
  );
}
