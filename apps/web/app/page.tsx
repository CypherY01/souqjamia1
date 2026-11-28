// The home page (task 4.3, plan/screens.md «الرئيسية», FR06): the latest listings (each card opens
// its listing) with a link to the whole market, and the six main categories («أخرى» is in the
// market's full list). Sold listings are not here (DEC84). An empty market invites the first
// listing instead of an empty area. Task 4.6: the latest wanted requests with a link to all of
// them (chapter 02, item 4); an empty section invites publication. That section is not counted in
// RL04 again: one view of the home page is one search (owner item 5).
import Link from "next/link";
import { headers } from "next/headers";
import { HOME_CATEGORY_KEYS, HOME_RECENT_COUNT, HOME_WANTED_COUNT } from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { ListingCard } from "../components/listings/ListingCard";
import { Alert } from "../components/ui/Alert";
import { LinkButton } from "../components/ui/Button";
import { EmptyState, ErrorState } from "../components/ui/States";
import { loadCatalog } from "../lib/catalog";
import { appDb } from "../lib/db/app-client";
import { traceIdOf } from "../lib/http/trace";
import { loadListingsPage, pageFavoriteMode, pageNow } from "../lib/listings/pages";
import { routes } from "../lib/routes";
import { loadWantedPage } from "../lib/wanted/pages";
import { WantedCard } from "../components/wanted/WantedCard";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

const LATEST = {
  q: null,
  category: null,
  condition: null,
  location: null,
  sort: "newest",
} as const;

export default async function HomePage() {
  const catalog = await loadCatalog(appDb(), traceIdOf(await headers()));
  const result = await loadListingsPage(LATEST, null, HOME_RECENT_COUNT);
  const wanted = await loadWantedPage(
    { q: null, category: null, location: null, urgent: null },
    null,
    HOME_WANTED_COUNT,
    { count: false },
  );
  const categories = catalog.categories.filter((category) =>
    (HOME_CATEGORY_KEYS as readonly string[]).includes(category.key),
  );
  const now = pageNow();
  const favorite = { mode: await pageFavoriteMode(), returnTo: routes.home };

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <h1>{t("common.app.name")}</h1>
        <p>{t("common.app.description")}</p>
      </header>

      {categories.length > 0 && (
        <section aria-labelledby="home-categories" className={styles.section}>
          <h2 id="home-categories">{t("market.home.categoriesTitle")}</h2>
          <ul className={styles.categories}>
            {categories.map((category) => (
              <li key={category.id}>
                <Link
                  className={styles.category}
                  href={`${routes.market}?${new URLSearchParams({ category: category.key }).toString()}`}
                >
                  {category.label_ar}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="home-recent" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 id="home-recent">{t("market.home.recentTitle")}</h2>
          <Link href={routes.market} className={styles.all}>
            {t("market.home.browseAll")}
          </Link>
        </div>
        {result.kind === "ok" &&
          (result.page.cards.length === 0 ? (
            <EmptyState
              title={t("market.home.emptyTitle")}
              body={t("market.home.emptyBody")}
              action={<LinkButton href={routes.sell}>{t("market.home.emptyAction")}</LinkButton>}
            />
          ) : (
            <ul className={styles.grid}>
              {result.page.cards.map((card, index) => (
                <li key={card.id}>
                  <ListingCard card={card} now={now} eager={index < 4} favorite={favorite} />
                </li>
              ))}
            </ul>
          ))}
        {result.kind === "limited" && (
          <Alert variant="warning" title={t("market.market.rateLimitedTitle")}>
            <p>{t("market.market.rateLimitedBody", { wait: formatWait(result.retryAfter) })}</p>
          </Alert>
        )}
        {(result.kind === "failed" || result.kind === "invalid") && (
          <ErrorState
            title={t("market.market.errorTitle")}
            body={t("market.market.errorBody")}
            action={
              <LinkButton href={routes.home} variant="secondary">
                {t("market.market.retry")}
              </LinkButton>
            }
          />
        )}
      </section>

      <section aria-labelledby="home-wanted" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 id="home-wanted">{t("wanted.home.title")}</h2>
          <Link href={routes.wanted} className={styles.all}>
            {t("wanted.home.all")}
          </Link>
        </div>
        {wanted.kind === "ok" &&
          (wanted.page.cards.length === 0 ? (
            <EmptyState
              title={t("wanted.home.emptyTitle")}
              body={t("wanted.home.emptyBody")}
              action={
                <LinkButton href={routes.wantedNew}>{t("wanted.home.emptyAction")}</LinkButton>
              }
            />
          ) : (
            <ul className={styles.wantedGrid}>
              {wanted.page.cards.map((card) => (
                <li key={card.id}>
                  <WantedCard card={card} now={now} />
                </li>
              ))}
            </ul>
          ))}
        {wanted.kind !== "ok" && (
          <ErrorState
            title={t("wanted.list.errorTitle")}
            body={t("wanted.list.errorBody")}
            action={
              <LinkButton href={routes.home} variant="secondary">
                {t("wanted.list.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
