// /admin/accounts/{id} «صفحة عضو» (task 7.4, FR54, FR78, SEC09, TC57, DEC114): one member for a
// staff member who may see them (else the same «العضو غير متاح»); each opening is audited
// (account.viewed). The head with the state, the facts (the email for the owner role only), the
// open cases with direct links, and the actions, the last five first (?history=all shows them all);
// the action panel beside it from 1440, a fixed «اتخذ إجراءً» below that. Read on the server through
// app.admin_account() and its companions (DEC77). Distinct states: the member, not available, and
// a failed read with a retry.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { BackLink } from "../../../../components/admin/BackLink";
import { AccountActions } from "../../../../components/admin/accounts/AccountActions";
import {
  AccountFacts,
  AccountHead,
  AccountHistory,
  AccountReports,
} from "../../../../components/admin/accounts/AccountView";
import styles from "../../../../components/admin/reports/reports.module.css";
import { LinkButton } from "../../../../components/ui/Button";
import { ErrorState } from "../../../../components/ui/States";
import { loadAdminAccount } from "../../../../lib/admin/account-pages";
import { adminMetadata, requireStaffPage } from "../../../../lib/admin/pages";
import { serverEnv } from "../../../../lib/env";
import { routes } from "../../../../lib/routes";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.account.title");
}

export default async function AdminAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const state = await requireStaffPage(routes.admin.account(id));
  if (state.kind !== "live") return null;
  const result = await loadAdminAccount(state.auth, id, (await searchParams).history === "all");
  const back = <BackLink href={routes.admin.accounts}>{t("admin.account.back")}</BackLink>;
  if (result.kind !== "ok") {
    return (
      <div className={styles.page}>
        {back}
        <h1>{t("admin.account.title")}</h1>
        {result.kind === "not_found" ? (
          <ErrorState
            title={t("admin.account.notFoundTitle")}
            body={t("admin.account.notFoundBody")}
          />
        ) : (
          <ErrorState
            title={t("admin.account.loadError")}
            body={t("admin.cases.errorBody")}
            action={
              <LinkButton href={routes.admin.account(id)} variant="secondary">
                {t("admin.cases.retry")}
              </LinkButton>
            }
          />
        )}
      </div>
    );
  }
  const { detail, now } = result;
  return (
    <div className={styles.case} data-admin-member={detail.account_status}>
      <div className={styles.caseHead}>
        {back}
        <AccountHead detail={detail} />
      </div>
      <div className={styles.caseSide}>
        <AccountActions
          detail={detail}
          owner={state.auth.state.roles.includes("owner")}
          now={now.toISOString()}
          siteKey={serverEnv().NEXT_PUBLIC_TURNSTILE_SITE_KEY}
        />
      </div>
      <div className={styles.caseMain}>
        <AccountFacts detail={detail} />
        <AccountReports detail={detail} now={now} />
        <AccountHistory detail={detail} />
      </div>
    </div>
  );
}
