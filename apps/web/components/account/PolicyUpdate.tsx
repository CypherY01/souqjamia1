// Task 7.8 (FR46, DEC36, DEC69, DEC118 e): a new version of the terms or the privacy policy on
// /account: the notice, «ما الذي تغيّر» (one to three lines) and the acknowledgment.
import { policyChanges, t } from "@souq/i18n";
import { Alert } from "../ui/Alert";
import { PolicyAcknowledgeForm, type PolicyInForce } from "./PolicyAcknowledgeForm";
import styles from "./PolicyAcknowledgeForm.module.css";

export function PolicyUpdate({ terms, privacy }: { terms: PolicyInForce; privacy: PolicyInForce }) {
  return (
    <div className={styles.update}>
      <Alert variant="warning" title={t("account.home.terms.title")}>
        <p>{t("account.home.terms.body")}</p>
      </Alert>
      <div>
        <h2 className={styles.changesTitle}>{t("account.home.terms.changes")}</h2>
        <ul className={styles.changes}>
          {policyChanges.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      </div>
      <PolicyAcknowledgeForm terms={terms} privacy={privacy} />
    </div>
  );
}
