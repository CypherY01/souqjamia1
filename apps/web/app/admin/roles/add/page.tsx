// /admin/roles/add «أضف مشرفاً» (task m3, FR77, DEC29, DEC109 e, DEC117 i, API087, API101): the owner
// role only (a moderator gets the generic 404, TC57). Three steps, all in the address, so the first
// two work without JavaScript and «رجوع» keeps the search: ?q= finds the member (API087's search),
// ?member= shows what a moderator may do, ?step=3 asks for the reason. The member is read again on
// every step: one who cannot be added stops there, with why. Distinct states: before a search, the
// members found, nobody found, a text that is too short, and a failed read with a retry.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { blockOf, CandidateList, ChosenMember } from "../../../../components/admin/AddModerator";
import { BackLink } from "../../../../components/admin/BackLink";
import { GrantForm } from "../../../../components/admin/GrantForm";
import { ModeratorPermissions } from "../../../../components/admin/Permissions";
import { SearchField } from "../../../../components/admin/SearchField";
import styles from "../../../../components/admin/admin.module.css";
import { LinkButton } from "../../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../../components/ui/States";
import { Stepper } from "../../../../components/ui/Stepper";
import { loadAdminAccounts, type AdminAccountsResult } from "../../../../lib/admin/account-pages";
import { adminMetadata, requireStaffPage } from "../../../../lib/admin/pages";
import { cx } from "../../../../lib/cx";
import { serverEnv } from "../../../../lib/env";
import { routes } from "../../../../lib/routes";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.grant.title", true);
}

type SearchParams = Record<string, string | string[] | undefined>;

function first(raw: SearchParams, name: string): string {
  const value = raw[name];
  return ((Array.isArray(value) ? value[0] : value) ?? "").trim();
}

function hrefOf(values: Record<string, string>): string {
  const params = new URLSearchParams(Object.entries(values).filter(([, value]) => value !== ""));
  const query = params.toString();
  return query === "" ? routes.admin.rolesAdd : `${routes.admin.rolesAdd}?${query}`;
}

export default async function AddModeratorPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const state = await requireStaffPage(routes.admin.rolesAdd, true);
  if (state.kind !== "live") return null;
  const raw = await searchParams;
  const q = first(raw, "q");
  const memberId = first(raw, "member").toLowerCase();
  const cursor = first(raw, "cursor");
  const step = memberId === "" ? 1 : first(raw, "step") === "3" ? 3 : 2;
  const supabaseUrl = serverEnv().NEXT_PUBLIC_SUPABASE_URL;

  // The profile id is one of API087's searches: no read of its own for the chosen member.
  const query = step === 1 ? q : memberId;
  const result: AdminAccountsResult | null =
    query === ""
      ? null
      : await loadAdminAccounts(
          state.auth,
          new URLSearchParams({ q: query, ...(step === 1 && cursor !== "" ? { cursor } : {}) }),
        );
  const member =
    step === 1 || result?.kind !== "ok"
      ? null
      : (result.page.items.find((item) => item.id === memberId) ?? null);

  const failed = (
    <ErrorState
      title={t("admin.accounts.errorTitle")}
      body={t("admin.cases.errorBody")}
      action={
        <LinkButton
          href={hrefOf({ q, member: memberId, step: step === 3 ? "3" : "" })}
          variant="secondary"
        >
          {t("admin.cases.retry")}
        </LinkButton>
      }
    />
  );

  return (
    <div className={cx(styles.stack, styles.narrow)} data-add-step={step}>
      <BackLink href={routes.admin.roles}>{t("admin.grants.title")}</BackLink>
      <h1>{t("admin.grant.title")}</h1>
      <div className={styles.steps}>
        <Stepper
          label={t("admin.grant.steps.label")}
          steps={[
            t("admin.grant.steps.member"),
            t("admin.grant.steps.permissions"),
            t("admin.grant.steps.confirm"),
          ]}
          current={step}
          chipsOnly
        />
      </div>
      {step === 1 ? (
        <>
          <SearchField
            id="grant-search"
            action={routes.admin.rolesAdd}
            label={t("admin.grant.search")}
            placeholder={t("admin.grant.search")}
            submitLabel={t("admin.grant.submitSearch")}
            value={q}
            error={result?.kind === "too_short" ? t("admin.accounts.tooShort") : undefined}
          />
          {result?.kind === "ok" &&
            (result.page.items.length === 0 ? (
              <EmptyState
                title={t("admin.accounts.emptyTitle")}
                body={t("admin.grant.emptyBody")}
              />
            ) : (
              <>
                <CandidateList
                  items={result.page.items}
                  supabaseUrl={supabaseUrl}
                  hrefOf={(id) => hrefOf({ q, member: id })}
                />
                {result.page.nextCursor !== null && (
                  <p>
                    <LinkButton
                      href={hrefOf({ q, cursor: result.page.nextCursor })}
                      variant="ghost"
                    >
                      {t("admin.accounts.more")}
                    </LinkButton>
                  </p>
                )}
              </>
            ))}
          {(result?.kind === "failed" || result?.kind === "invalid") && failed}
        </>
      ) : result?.kind === "failed" ? (
        failed
      ) : member === null || blockOf(member) !== null ? (
        <>
          {member === null ? (
            <p>{t("admin.grant.notFound")}</p>
          ) : (
            <ChosenMember member={member} supabaseUrl={supabaseUrl} />
          )}
          <div className={styles.footRow}>
            <LinkButton href={hrefOf({ q })} variant="secondary" size="lg">
              {t("admin.grant.previous")}
            </LinkButton>
          </div>
        </>
      ) : step === 2 ? (
        <>
          <ChosenMember member={member} supabaseUrl={supabaseUrl} />
          <ModeratorPermissions />
          <div className={styles.footRow}>
            <LinkButton href={hrefOf({ q, member: member.id, step: "3" })} size="lg">
              {t("admin.grant.next")}
            </LinkButton>
            <LinkButton href={hrefOf({ q })} variant="secondary" size="lg">
              {t("admin.grant.previous")}
            </LinkButton>
          </div>
        </>
      ) : (
        <>
          <ChosenMember member={member} supabaseUrl={supabaseUrl} />
          <GrantForm
            member={{ id: member.id, name: member.display_name }}
            backHref={hrefOf({ q, member: member.id })}
            siteKey={serverEnv().NEXT_PUBLIC_TURNSTILE_SITE_KEY}
          />
        </>
      )}
    </div>
  );
}
