"use client";
// Task 7.1 (DEC38, DEC109 c): the admin panel without a live admin session asks for the password
// (API009). The new session it gets starts the admin session when the page reloads; the member's
// own session in the market never ends here. The title and the field only on the first opening
// (DEC118); an ended admin session keeps its one line (DEC117).
import { useRouter } from "next/navigation";
import { t } from "@souq/i18n";
import { ReauthForm } from "../account/ReauthForm";
import styles from "./admin.module.css";

const TITLE_ID = "admin-gate-title";

export function AdminGate({ siteKey, expired }: { siteKey: string; expired: boolean }) {
  const router = useRouter();
  return (
    <div className={styles.gate}>
      <h1 id={TITLE_ID}>{t("admin.gate.title")}</h1>
      <ReauthForm
        siteKey={siteKey}
        expired={false}
        titleId={TITLE_ID}
        line={expired ? t("admin.gate.expired") : undefined}
        onDone={() => {
          router.refresh();
        }}
      />
    </div>
  );
}
