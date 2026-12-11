// Task 4.3 in the component gallery: listing cards in each state, «الصور قيد التجهيز», the image
// gallery, the market filters and results (exact and close), and the market's page states.
// Task 4.5: the favorite control in each state (unsaved, saved, sending, guest, failures) and
// the favorites list with an available and an unavailable item.
// DEC97 (task m1): a card and the listing page of a listing without images, and the seven
// category icons; DEC102: a member's own card has no favorite control.
// The pictures are inline SVG data (img-src allows data:), so the gallery needs no Storage.
import { enums, favoriteView } from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { FavoriteButton } from "../../../components/listings/FavoriteButton";
import { FavoritesList } from "../../../components/listings/FavoritesList";
import { ImageGallery } from "../../../components/listings/ImageGallery";
import { ImagesPending } from "../../../components/listings/ImagesPending";
import { NoImage } from "../../../components/listings/NoImage";
import { ListingCard } from "../../../components/listings/ListingCard";
import { MarketFilters } from "../../../components/listings/MarketFilters";
import { MarketResults } from "../../../components/listings/MarketResults";
import { Alert } from "../../../components/ui/Alert";
import { Button, LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import type { CatalogRef } from "../../../lib/catalog";
import type { ListingCard as Card } from "../../../lib/listings/public";
import type { ImageSet } from "../../../lib/media/public";
import { routes } from "../../../lib/routes";
import styles from "./page.module.css";

function picture(background: string, shape: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="${background}"/><circle cx="200" cy="150" r="80" fill="${shape}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function imageSet(background: string, shape: string): ImageSet {
  const src = picture(background, shape);
  return { w150: src, w600: src, w1200: src };
}

/** Task 4.5: a listing id no listing has (the gallery's buttons answer «غير متاح»). */
const DEV_ID = "00000000-0000-4000-8000-000000000199";

const GREEN = imageSet("#EAF2EE", "#0B3B2D");
const GOLD = imageSet("#F5EFE0", "#C59B27");
const DARK = imageSet("#06241B", "#FAF9F5");

const category: CatalogRef = {
  id: "00000000-0000-4000-8000-000000000001",
  key: "books_study",
  label_ar: t("dev.listings.category"),
  label_en: null,
};

function card(
  n: number,
  title: string,
  overrides: Partial<Card>,
  createdAt: Date,
  match?: Card["match"],
): Card {
  const value: Card = {
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`,
    title,
    price_minor: 35000,
    is_negotiable: false,
    condition: "good",
    category,
    primary_image: GREEN,
    has_images: true,
    is_favorite: false,
    status: "active",
    seller_student_badge: false,
    created_at: createdAt.toISOString(),
    ...overrides,
  };
  if (match !== undefined) value.match = match;
  return value;
}

/** A category reference for the gallery (the label is the same fake one). */
function refOf(key: enums.CategoryKey): CatalogRef {
  return { ...category, key };
}

export function ListingsGallery({ now }: { now: Date }) {
  const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000);
  // DEC102: the reader's own listing has no is_favorite.
  const ownCard: Card = card(10, t("dev.listings.own"), {}, hoursAgo(6));
  delete ownCard.is_favorite;
  const cards: Card[] = [
    card(1, t("dev.listings.ready"), { is_negotiable: true }, hoursAgo(1)),
    card(2, t("dev.listings.pending"), { primary_image: null }, hoursAgo(0)),
    card(
      9,
      t("dev.listings.noImage"),
      { primary_image: null, has_images: false, category: refOf("electronics") },
      hoursAgo(2),
    ),
    card(3, t("dev.listings.free"), { price_minor: 0 }, hoursAgo(5)),
    card(
      4,
      t("dev.listings.student"),
      { seller_student_badge: true, primary_image: GOLD },
      hoursAgo(30),
    ),
    card(5, t("dev.listings.sold"), { status: "sold", primary_image: DARK }, hoursAgo(200)),
    card(
      6,
      t("dev.listings.longTitle"),
      { condition: "new_boxed", price_minor: 120000 },
      hoursAgo(3),
    ),
  ];
  const results: Card[] = [
    card(7, t("dev.listings.exact"), {}, hoursAgo(2), "exact"),
    card(8, t("dev.listings.close"), { primary_image: GOLD }, hoursAgo(4), "close"),
  ];

  return (
    <>
      <h3>{t("dev.listings.cards")}</h3>
      <ul className={styles.listingGrid}>
        {cards.map((item) => (
          <li key={item.id}>
            <ListingCard
              card={item}
              now={now}
              favorite={{ mode: "member", returnTo: routes.market }}
            />
          </li>
        ))}
        <li>
          {/* DEC102: the member's own listing (no is_favorite), no favorite control. */}
          <ListingCard
            card={ownCard}
            now={now}
            favorite={{ mode: "member", returnTo: routes.market }}
          />
        </li>
      </ul>

      <h3>{t("dev.listings.noImageIcons")}</h3>
      <ul className={styles.listingGrid}>
        {enums.CategoryKey.map((key) => (
          <li key={key} className={styles.listingIcon}>
            <NoImage category={refOf(key)} compact />
            <p>{key}</p>
          </li>
        ))}
      </ul>

      <h3>{t("dev.listings.noImageFull")}</h3>
      <div className={styles.listingMedia}>
        <NoImage category={category} />
      </div>

      <h3>{t("dev.listings.pendingFull")}</h3>
      <div className={styles.listingMedia}>
        <ImagesPending />
      </div>

      <h3>{t("dev.listings.gallery")}</h3>
      <div className={styles.listingMedia}>
        <ImageGallery
          images={[GREEN, GOLD, DARK]}
          title={t("dev.listings.ready")}
          hasImages
          category={category}
        />
      </div>

      <h3>{t("dev.listings.filters")}</h3>
      <MarketFilters
        filters={{
          q: t("dev.listings.query"),
          category: "books_study",
          condition: null,
          sort: "price_asc",
        }}
        catalog={{ categories: [category] }}
      />

      <h3>{t("dev.listings.results")}</h3>
      <MarketResults
        initialCards={results}
        initialCursor={null}
        query=""
        now={now.toISOString()}
        favorite={{ mode: "guest", returnTo: routes.market }}
      />

      <h3>{t("dev.favorites.button")}</h3>
      <div className={styles.states}>
        <FavoriteButton
          listingId={DEV_ID}
          title={t("dev.listings.ready")}
          saved={false}
          mode="member"
          returnTo={routes.market}
          size="page"
        />
        <FavoriteButton
          listingId={DEV_ID}
          title={t("dev.listings.ready")}
          saved
          mode="member"
          returnTo={routes.market}
          size="page"
        />
        <Button variant="secondary" loading loadingLabel={t("favorites.button.pending")}>
          {t("favorites.button.saveLong")}
        </Button>
        <FavoriteButton
          listingId={DEV_ID}
          title={t("dev.listings.ready")}
          saved={false}
          mode="guest"
          returnTo={routes.market}
          size="page"
        />
        <FavoriteButton
          listingId={DEV_ID}
          title={t("dev.listings.ready")}
          saved={false}
          mode="member"
          returnTo={routes.market}
          size="page"
          initialProblem={{ kind: "failed" }}
        />
        <FavoriteButton
          listingId={DEV_ID}
          title={t("dev.listings.ready")}
          saved={false}
          mode="member"
          returnTo={routes.market}
          size="page"
          initialProblem={{ kind: "rate", wait: 600 }}
        />
      </div>

      <h3>{t("dev.favorites.list")}</h3>
      <FavoritesList
        initialItems={[
          favoriteView(cards[0]?.id ?? DEV_ID, hoursAgo(2).toISOString(), {
            ...(cards[0] as Card),
            is_favorite: true,
          }),
          favoriteView<Card>(DEV_ID, hoursAgo(48).toISOString(), null),
        ]}
        initialCursor={null}
        now={now.toISOString()}
        here={routes.account.favorites}
      />

      <h3>{t("dev.listings.states")}</h3>
      <div className={styles.states}>
        <EmptyState
          headingLevel={3}
          title={t("market.market.emptyTitle")}
          body={t("market.market.emptyBody")}
          action={
            <LinkButton href={routes.market} variant="secondary">
              {t("market.market.reset")}
            </LinkButton>
          }
        />
        <ErrorState
          headingLevel={3}
          title={t("market.market.errorTitle")}
          body={t("market.market.errorBody")}
          action={
            <LinkButton href={routes.market} variant="secondary">
              {t("market.market.retry")}
            </LinkButton>
          }
        />
        <ErrorState
          headingLevel={3}
          title={t("market.market.invalidTitle")}
          body={t("market.market.invalidBody")}
          action={
            <LinkButton href={routes.market} variant="secondary">
              {t("market.market.invalidAction")}
            </LinkButton>
          }
        />
        <Alert variant="warning" title={t("market.market.rateLimitedTitle")}>
          <p>{t("market.market.rateLimitedBody", { wait: formatWait(40) })}</p>
        </Alert>
        <Alert variant="danger" title={t("market.market.loadMoreFailed")}>
          <p>{t("market.market.errorBody")}</p>
        </Alert>
      </div>
    </>
  );
}
