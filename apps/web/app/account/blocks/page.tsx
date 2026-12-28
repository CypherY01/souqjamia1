// /account/blocks «المحظورون» (task 5.7, plan/screens.md «قائمة الحظر», FR63, BR16, API064, API063,
// DEC95): the member's private block list, newest first, read on the server through
// app.my_blocks() (DEC77), and «رفع الحظر» for each (nothing cancelled comes back). A member page:
// a guest goes to the login page and comes back, a restricted account or one awaiting deletion to
// /restricted; a member who cannot write yet sees why. Distinct states: the list, an empty list, a
// bad link (cursor), and a failed read with a retry. The loading state is the root loading.tsx.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { BlocksList } from "../../../components/conversations/BlocksList";
import { Alert } from "../../../components/ui/Alert";
import { LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { loadBlocksPage } from "../../../lib/blocks/pages";
import { routes } from "../../../lib/routes";
import page from "../listings/page.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("blocks.list.title") };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function BlocksPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const auth = await requireMemberPage(routes.account.blocks);
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={page.page}>
        <h1>{t("blocks.list.title")}</h1>
        <Alert variant="warning" title={t(`myListings.blocked.${denial}.title`)}>
          <p>
            {denial === "TERMS_NOT_ACKNOWLEDGED"
              ? t("wanted.blocked.TERMS_NOT_ACKNOWLEDGED.body")
              : t("blocks.error.account")}
          </p>
        </Alert>
        <p className={page.action}>
          <LinkButton href={routes.account.home}>{t("myListings.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const raw = (await searchParams).cursor;
  const cursor = Array.isArray(raw) ? raw[0] : raw;
  const params = new URLSearchParams();
  if (cursor !== undefined) params.set("cursor", cursor);
  const result = await loadBlocksPage(auth, params);
  const here =
    params.size === 0 ? routes.account.blocks : `${routes.account.blocks}?${params.toString()}`;

  return (
    <div className={page.page}>
      <h1>{t("blocks.list.title")}</h1>
      <section aria-label={t("blocks.list.title")}>
        {result.kind === "ok" &&
          (result.page.items.length === 0 ? (
            <EmptyState title={t("blocks.list.empty")} body={t("blocks.list.intro")} />
          ) : (
            <BlocksList initialItems={result.page.items} initialCursor={result.page.nextCursor} />
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("blocks.list.errorTitle")}
            body={t("blocks.list.errorBody")}
            action={
              <LinkButton href={routes.account.blocks} variant="secondary">
                {t("blocks.list.retry")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("blocks.list.errorTitle")}
            body={t("blocks.list.errorBody")}
            action={
              <LinkButton href={here} variant="secondary">
                {t("blocks.list.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
