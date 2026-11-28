// /wanted «طلبات الشراء» (task 4.6, plan/screens.md, FR25, RL04, DEC87): the active requests with
// the search and filters in the URL (applying them shows the first page; «إعادة ضبط» returns to
// /wanted). Distinct states: no results (with the filters still shown), nothing at all (an
// invitation to publish), a failed read with a retry that keeps the filters, a link with a bad
// filter or cursor, and RL04's wait.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { parseWantedParams, stripBidiControls, wantedSearchParams } from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { WantedFilters } from "../../components/wanted/WantedFilters";
import { WantedResults } from "../../components/wanted/WantedResults";
import styles from "../../components/wanted/wanted.module.css";
import { Alert } from "../../components/ui/Alert";
import { LinkButton } from "../../components/ui/Button";
import { EmptyState, ErrorState } from "../../components/ui/States";
import { loadCatalog } from "../../lib/catalog";
import { appDb } from "../../lib/db/app-client";
import { DEFAULT_LIMIT } from "../../lib/http/cursor";
import { traceIdOf } from "../../lib/http/trace";
import { pageNow } from "../../lib/listings/pages";
import { routes } from "../../lib/routes";
import { loadWantedPage } from "../../lib/wanted/pages";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("wanted.list.title") };

type SearchParams = Record<string, string | string[] | undefined>;

function urlParams(raw: SearchParams): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(name, first);
  }
  return params;
}

export default async function WantedPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = urlParams(await searchParams);
  const parsed = parseWantedParams(params);
  const catalog = await loadCatalog(appDb(), traceIdOf(await headers()));
  const filters = parsed.ok
    ? parsed.filters
    : { q: null, category: null, location: null, urgent: null };
  const cursor = params.get("cursor");
  const result = parsed.ok
    ? await loadWantedPage(filters, cursor === "" ? null : cursor, DEFAULT_LIMIT, { count: true })
    : ({ kind: "invalid" } as const);
  const query = wantedSearchParams(filters).toString();
  const firstPage = query === "" ? routes.wanted : `${routes.wanted}?${query}`;
  const here = params.size === 0 ? routes.wanted : `${routes.wanted}?${params.toString()}`;
  const filtered =
    filters.q !== null ||
    filters.category !== null ||
    filters.location !== null ||
    filters.urgent !== null;

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <h1>{t("wanted.list.title")}</h1>
        <LinkButton href={routes.wantedNew}>{t("wanted.list.newAction")}</LinkButton>
      </div>
      <p className={styles.intro}>{t("wanted.list.intro")}</p>
      {filters.q !== null && (
        <p className={styles.resultsFor}>
          {t("wanted.list.resultsFor")}{" "}
          <q className={styles.query}>
            <bdi>{stripBidiControls(filters.q)}</bdi>
          </q>
        </p>
      )}
      <WantedFilters filters={filters} catalog={catalog} />
      <section aria-label={t("wanted.list.listLabel")} className={styles.results}>
        {result.kind === "ok" &&
          (result.page.cards.length === 0 ? (
            filtered ? (
              <EmptyState
                title={t("wanted.list.emptyTitle")}
                body={t("wanted.list.emptyBody")}
                action={
                  <LinkButton href={routes.wanted} variant="secondary">
                    {t("wanted.list.reset")}
                  </LinkButton>
                }
              />
            ) : (
              <EmptyState
                title={t("wanted.list.emptyAllTitle")}
                body={t("wanted.list.emptyAllBody")}
                action={
                  <LinkButton href={routes.wantedNew}>{t("wanted.list.newAction")}</LinkButton>
                }
              />
            )
          ) : (
            <WantedResults
              initialCards={result.page.cards}
              initialCursor={result.page.nextCursor}
              query={query}
              now={pageNow().toISOString()}
            />
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("wanted.list.invalidTitle")}
            body={t("wanted.list.invalidBody")}
            action={
              <LinkButton href={parsed.ok ? firstPage : routes.wanted} variant="secondary">
                {t("wanted.list.invalidAction")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "limited" && (
          <Alert variant="warning" title={t("wanted.list.rateLimitedTitle")}>
            <p>{t("wanted.list.rateLimitedBody", { wait: formatWait(result.retryAfter) })}</p>
            <p>
              <LinkButton href={here} variant="secondary">
                {t("wanted.list.retry")}
              </LinkButton>
            </p>
          </Alert>
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("wanted.list.errorTitle")}
            body={t("wanted.list.errorBody")}
            action={
              <LinkButton href={here} variant="secondary">
                {t("wanted.list.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
