// /admin/accounts «الأعضاء» (task 7.4, FR54, FR77, API087, DEC114 a to c): finds a member by a part
// of the name, the profile link or id, or the whole email (the owner role only). Without a search
// it lists the suspended and banned accounts only, never every member. Read on the server through
// app.admin_accounts() (DEC77) in a live admin session; the form and the filters work without
// JavaScript. Distinct states: before a search, results, nobody found, a text that is too short, a
// bad link, and a failed read with a retry; the panel's gate when the session ends.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { AccountList, AccountSearch } from "../../../components/admin/accounts/AccountList";
import styles from "../../../components/admin/reports/reports.module.css";
import reportStyles from "../../../components/reports/reports.module.css";
import wantedStyles from "../../../components/wanted/wanted.module.css";
import { LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import { loadAdminAccounts } from "../../../lib/admin/account-pages";
import { adminMetadata, requireStaffPage } from "../../../lib/admin/pages";
import { cx } from "../../../lib/cx";
import { serverEnv } from "../../../lib/env";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.accounts.title");
}

type SearchParams = Record<string, string | string[] | undefined>;

function first(raw: SearchParams, name: string): string {
  const value = raw[name];
  return ((Array.isArray(value) ? value[0] : value) ?? "").trim();
}

function hrefOf(q: string, status: string | null, cursor: string | null = null): string {
  const params = new URLSearchParams();
  if (q !== "") params.set("q", q);
  if (status !== null) params.set("status", status);
  if (cursor !== null) params.set("cursor", cursor);
  const query = params.toString();
  return query === "" ? routes.admin.accounts : `${routes.admin.accounts}?${query}`;
}

export default async function AdminAccountsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const state = await requireStaffPage(routes.admin.accounts);
  if (state.kind !== "live") return null;
  const raw = await searchParams;
  const q = first(raw, "q");
  // «النشطة» needs a search (never every member), so without one it is no filter.
  const statuses =
    q === "" ? (["suspended", "banned"] as const) : (["active", "suspended", "banned"] as const);
  const status = statuses.find((value) => value === first(raw, "status")) ?? null;
  const params = new URLSearchParams();
  if (q !== "") params.set("q", q);
  if (status !== null) params.set("status", status);
  const cursor = first(raw, "cursor");
  if (cursor !== "") params.set("cursor", cursor);
  const result = await loadAdminAccounts(state.auth, params);
  const owner = state.auth.state.roles.includes("owner");

  return (
    <div className={styles.page}>
      <h1>{t("admin.accounts.title")}</h1>
      <AccountSearch
        q={q}
        status={status}
        owner={owner}
        error={result.kind === "too_short" ? t("admin.accounts.tooShort") : undefined}
      />
      <nav aria-label={t("admin.accounts.filter.label")} className={styles.filterGroup}>
        <p className={styles.filterLabel} aria-hidden="true">
          {t("admin.accounts.filter.label")}
        </p>
        <ul className={reportStyles.filters}>
          {[null, ...statuses].map((value) => (
            <li key={value ?? "any"}>
              <a
                className={cx(wantedStyles.tab, reportStyles.filter)}
                href={hrefOf(q, value)}
                aria-current={value === status ? "page" : undefined}
              >
                {t(`admin.accounts.filter.${value ?? (q === "" ? "restricted" : "any")}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-labelledby="accounts-list" className={styles.lines}>
        <h2 id="accounts-list" className="visually-hidden">
          {q === "" ? t("admin.accounts.restrictedTitle") : t("admin.accounts.resultsTitle")}
        </h2>
        {result.kind === "ok" &&
          (result.page.items.length === 0 ? (
            <EmptyState
              title={
                q === "" ? t("admin.accounts.emptyRestricted") : t("admin.accounts.emptyTitle")
              }
              body={
                q === "" ? t("admin.accounts.emptyRestrictedBody") : t("admin.accounts.emptyBody")
              }
            />
          ) : (
            <>
              <AccountList
                items={result.page.items}
                supabaseUrl={serverEnv().NEXT_PUBLIC_SUPABASE_URL}
              />
              {result.page.nextCursor !== null && (
                <p>
                  <LinkButton href={hrefOf(q, status, result.page.nextCursor)} variant="ghost">
                    {t("admin.accounts.more")}
                  </LinkButton>
                </p>
              )}
            </>
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("admin.accounts.errorTitle")}
            body={t("admin.cases.invalid")}
            action={
              <LinkButton href={routes.admin.accounts} variant="secondary">
                {t("admin.accounts.fromStart")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("admin.accounts.errorTitle")}
            body={t("admin.cases.errorBody")}
            action={
              <LinkButton href={hrefOf(q, status)} variant="secondary">
                {t("admin.cases.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
