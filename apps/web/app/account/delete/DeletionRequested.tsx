// Task 8.3 (DEC121, FR72): what /account/delete becomes once the deletion is requested: the last
// day to recover the account, and how. It holds no name or address: the session has ended.
import { t } from "@souq/i18n";
import { DateTimeText } from "../../../components/ui/Display";
import { LinkButton } from "../../../components/ui/Button";
import { routes } from "../../../lib/routes";
import styles from "./delete.module.css";

const STEPS = ["login", "request", "open"] as const;

export function DeletionRequested({ until }: { until: string }) {
  return (
    <>
      <h1>{t("account.delete.done.title")}</h1>
      <p>{t("account.delete.done.body")}</p>
      <section className={styles.section} aria-labelledby="deletion-deadline-title">
        <h2 id="deletion-deadline-title">{t("account.delete.done.deadlineTitle")}</h2>
        <p className={styles.deadline}>
          <DateTimeText value={until} />
        </p>
        <p className={styles.note}>{t("account.delete.done.after")}</p>
      </section>
      <section className={styles.section} aria-labelledby="deletion-how-title">
        <h2 id="deletion-how-title">{t("account.delete.done.howTitle")}</h2>
        <ol className={styles.list}>
          {STEPS.map((step) => (
            <li key={step}>{t(`account.delete.done.steps.${step}`)}</li>
          ))}
        </ol>
        <p className={styles.note}>{t("account.delete.done.notYou")}</p>
      </section>
      <LinkButton href={routes.home}>{t("account.delete.done.home")}</LinkButton>
    </>
  );
}
