// /admin/roles «الأدوار» (task 7.1, FR77, DEC29, DEC109 e, API100 to API102): the owner role only
// (a moderator gets the generic 404, TC57). The grants and their history, read on the server
// through app.role_grants() (DEC77) in a live admin session. DEC117 i and j: who has a role now
// first, «أضف مشرفاً» as a button to its own page, and the revoked roles folded. Distinct states: the lists (history may be empty), and a failed read with a retry.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Plus } from "lucide-react";
import { log } from "@souq/log";
import { t } from "@souq/i18n";
import { RoleAdmin } from "../../../components/admin/RoleAdmin";
import styles from "../../../components/admin/admin.module.css";
import { LinkButton } from "../../../components/ui/Button";
import { ErrorState } from "../../../components/ui/States";
import { adminMetadata, requireStaffPage } from "../../../lib/admin/pages";
import { roleGrantRows, type RoleGrant } from "../../../lib/admin/roles";
import { cx } from "../../../lib/cx";
import { appDb } from "../../../lib/db/app-client";
import { serverEnv } from "../../../lib/env";
import { traceIdOf } from "../../../lib/http/trace";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

// Owner review of 7.1, items 2 and 3: the owner's page; the generic 404 title for anyone else.
export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.grants.title", true);
}

export default async function AdminRolesPage() {
  const state = await requireStaffPage(routes.admin.roles, true);
  if (state.kind !== "live") return null;
  const traceId = traceIdOf(await headers());
  let grants: RoleGrant[] | null = null;
  try {
    grants = await appDb().withActor(state.auth.identity.claims, traceId, (tx) =>
      roleGrantRows(tx, null),
    );
  } catch (error) {
    log.warn("admin.roles_unavailable", { trace_id: traceId, name: (error as Error).name });
  }
  return (
    <div className={cx(styles.stack, styles.narrow)}>
      <div className={styles.titleRow}>
        <h1>{t("admin.grants.title")}</h1>
        <LinkButton href={routes.admin.rolesAdd}>
          <Plus size={18} aria-hidden="true" focusable="false" />
          {t("admin.grant.title")}
        </LinkButton>
      </div>
      {grants === null ? (
        <ErrorState
          title={t("admin.grants.loadError")}
          action={<LinkButton href={routes.admin.roles}>{t("admin.grants.retry")}</LinkButton>}
        />
      ) : (
        <RoleAdmin grants={grants} siteKey={serverEnv().NEXT_PUBLIC_TURNSTILE_SITE_KEY} />
      )}
    </div>
  );
}
