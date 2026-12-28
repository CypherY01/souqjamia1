// Task 7.8 (DEC118): the blocks of a policy text (a paragraph, a small title, both lists, the three
// tables, each one card on a phone) and the notice of a new version with its acknowledgment.
import { policyTexts, t } from "@souq/i18n";
import { PolicyUpdate } from "../../../components/account/PolicyUpdate";
import { PolicyBlocks } from "../../../components/policies/PolicyBlocks";
import { routes } from "../../../lib/routes";
import styles from "./page.module.css";

const CONTACT = "contact@souqjamia1.test";

export function PoliciesGallery() {
  const blocks = policyTexts.privacy.sections
    .filter((section) => ["s2", "s7", "s8", "s10"].includes(section.id))
    .flatMap((section) => section.blocks);
  return (
    <div className={styles.stack}>
      <p>{t("dev.policies.blocks")}</p>
      <PolicyBlocks blocks={blocks} contact={CONTACT} />
      <p>{t("dev.policies.update")}</p>
      <PolicyUpdate
        terms={{ version: policyTexts.terms.version ?? "", path: routes.terms }}
        privacy={{ version: policyTexts.privacy.version ?? "", path: routes.privacy }}
      />
    </div>
  );
}
