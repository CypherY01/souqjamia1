// /account/wanted «طلباتي» (task 4.6, plan/screens.md, FR27, UC09, API044, API047): three tabs as
// links (?status=, the active one by default, working without JavaScript), one page of the tab
// read on the server through app.my_wanted() (DEC77, the state now: DEC87), and the client part
// for the actions and «أظهر المزيد». A member page: a guest goes to the login page and comes back,
// a restricted account or one awaiting deletion to /restricted. A member who cannot write yet sees
// why. Distinct states: the list, an empty tab, a bad link (tab or cursor), and a failed read with
// a retry.
import type { Metadata } from "next";
import { MY_WANTED_TABS } from "@souq/domain";
import { t } from "@souq/i18n";
import { Alert } from "../../../components/ui/Alert";
import { LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import { MyWanted } from "../../../components/wanted/MyWanted";
import styles from "../../../components/wanted/wanted.module.css";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { pageNow } from "../../../lib/listings/pages";
import { serverEnv } from "../../../lib/env";
import { routes } from "../../../lib/routes";
import { loadMyWantedPage } from "../../../lib/wanted/pages";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("wanted.mine.title") };

type SearchParams = Record<string, string | string[] | undefined>;

function urlParams(raw: SearchParams): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(name, first);
  }
  return params;
}

export default async function MyWantedPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const auth = await requireMemberPage(routes.account.wanted);
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={styles.narrow}>
        <h1>{t("wanted.mine.title")}</h1>
        <Alert variant="warning" title={t(`wanted.blocked.${denial}.title`)}>
          <p>{t(`wanted.blocked.${denial}.body`)}</p>
        </Alert>
        <p>
          <LinkButton href={routes.account.home}>{t("wanted.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const params = urlParams(await searchParams);
  const requested = params.get("status");
  const tab = MY_WANTED_TABS.find((value) => value === requested) ?? "active";
  const result = await loadMyWantedPage(auth, params);
  const here =
    params.size === 0 ? routes.account.wanted : `${routes.account.wanted}?${params.toString()}`;

  return (
    <div className={styles.narrow}>
      <div className={styles.head}>
        <h1>{t("wanted.mine.title")}</h1>
        <LinkButton href={routes.wantedNew}>{t("wanted.mine.empty.action")}</LinkButton>
      </div>
      <nav aria-label={t("wanted.mine.tabs.label")}>
        <ul className={styles.tabs}>
          {MY_WANTED_TABS.map((value) => (
            <li key={value}>
              <a
                className={styles.tab}
                href={`${routes.account.wanted}?status=${value}`}
                aria-current={value === tab ? "page" : undefined}
              >
                {t(`wanted.mine.tabs.${value}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label={t(`wanted.mine.tabs.${tab}`)}>
        {result.kind === "ok" &&
          (result.page.items.length === 0 ? (
            <EmptyState
              title={t(`wanted.mine.empty.${tab}.title`)}
              body={t(`wanted.mine.empty.${tab}.body`)}
              action={
                tab === "active" ? (
                  <LinkButton href={routes.wantedNew}>{t("wanted.mine.empty.action")}</LinkButton>
                ) : undefined
              }
            />
          ) : (
            <MyWanted
              tab={tab}
              initialItems={result.page.items}
              initialCursor={result.page.nextCursor}
              now={pageNow().toISOString()}
              contactEmail={serverEnv().CONTACT_EMAIL}
            />
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("wanted.mine.states.invalidTitle")}
            body={t("wanted.mine.states.invalidBody")}
            action={
              <LinkButton href={routes.account.wanted} variant="secondary">
                {t("wanted.mine.states.invalidAction")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("wanted.mine.states.errorTitle")}
            body={t("wanted.mine.states.errorBody")}
            action={
              <LinkButton href={here} variant="secondary">
                {t("wanted.mine.states.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
