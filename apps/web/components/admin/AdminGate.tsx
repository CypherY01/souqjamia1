"use client";
// Task 7.1 (DEC38, DEC109 c): the admin panel without a live admin session asks for the password
// (API009). The new session it gets starts the admin session when the page reloads; the member's
// own session in the market never ends here.
import { useRouter } from "next/navigation";
import { t } from "@souq/i18n";
import { ReauthForm } from "../account/ReauthForm";
import { Alert } from "../ui/Alert";
import styles from "./admin.module.css";

export function AdminGate({ siteKey, expired }: { siteKey: string; expired: boolean }) {
  const router = useRouter();
  return (
    <div className={styles.gate}>
      <h1>{t("admin.gate.title")}</h1>
      {expired && (
        <Alert variant="info" title={t("ui.alert.info")}>
          {t("admin.gate.expired")}
        </Alert>
      )}
      <ReauthForm
        siteKey={siteKey}
        expired={false}
        onDone={() => {
          router.refresh();
        }}
      />
    </div>
  );
}
