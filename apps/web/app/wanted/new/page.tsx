// /wanted/new «نشر طلب شراء» (task 4.6, plan/screens.md, FR26, UC08, DEC18): one form. A member
// page: a guest goes to the login page and comes back, a restricted account or one awaiting
// deletion to /restricted. A member who cannot write yet (email not confirmed while confirmation
// is on, or new policy versions not acknowledged) sees why, and the account page where it is
// done; API045 refuses both anyway. The pick lists are read on the server (DEC77).
import type { Metadata } from "next";
import { headers } from "next/headers";
import { t } from "@souq/i18n";
import { Alert } from "../../../components/ui/Alert";
import { LinkButton } from "../../../components/ui/Button";
import { WantedForm } from "../../../components/wanted/WantedForm";
import styles from "../../../components/wanted/wanted.module.css";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { loadCatalog } from "../../../lib/catalog";
import { appDb } from "../../../lib/db/app-client";
import { traceIdOf } from "../../../lib/http/trace";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("wanted.form.newTitle") };

export default async function NewWantedPage() {
  const auth = await requireMemberPage(routes.wantedNew);
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={styles.narrow}>
        <h1>{t("wanted.form.newTitle")}</h1>
        <Alert variant="warning" title={t(`wanted.blocked.${denial}.title`)}>
          <p>{t(`wanted.blocked.${denial}.body`)}</p>
        </Alert>
        <p>
          <LinkButton href={routes.account.home}>{t("wanted.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const catalog = await loadCatalog(appDb(), traceIdOf(await headers()));
  return (
    <div className={styles.narrow}>
      <h1>{t("wanted.form.newTitle")}</h1>
      <p className={styles.intro}>{t("wanted.form.newIntro")}</p>
      <WantedForm
        catalog={{
          categories: catalog.categories.map((category) => ({
            id: category.id,
            label: category.label_ar,
          })),
          points: catalog.meeting_points.map((point) => ({ id: point.id, label: point.label_ar })),
        }}
      />
    </div>
  );
}
