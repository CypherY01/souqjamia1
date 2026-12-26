// /listing/{id} «تفاصيل إعلان» (task 4.3, plan/screens.md, FR13, UC04, TC05, TC31, TC81): the
// images (or «الصور قيد التجهيز»), the title, price, condition, category (no meeting place since
// DEC96), the description as plain text with its line breaks and safe links, and the
// seller. A sold listing keeps its page with its state (DEC84). Anything the public may not see
// is the generic «غير متاح» page, the same for every reason.
// Task 5.1: «تواصل» (ContactButton) from API032's capabilities: the conversation (API051), the
// guest's sign-in, or the reason it is unavailable.
// Task 4.4: the seller's note links to «إعلاناتي».
// Task 4.5: the favorite control next to the price; none on the seller's own listing (DEC102).
// DEC97: a listing without images shows its category's icon. DEC100: «انشر مثله» for the seller
// of a sold listing (an archived one has no public page).
// Task 4.7: the seller's avatar, and the name links to the public profile (MemberSummary).
// DEC103 (task m2): the seller's note and «بيع هذا الغرض» are thin strips, the condition its
// colored chip, the facts a small table; the condition's long hint is gone from this page.
import type { Metadata } from "next";
import { CircleCheck, Store } from "lucide-react";
import { notFound } from "next/navigation";
import { cache } from "react";
import { t } from "@souq/i18n";
import { ContactButton } from "../../../components/conversations/ContactButton";
import { ImageGallery } from "../../../components/listings/ImageGallery";
import { SafeText } from "../../../components/text/SafeText";
import { MemberSummary } from "../../../components/profile/MemberSummary";
import { CategoryIcon } from "../../../components/listings/CategoryIcon";
import { ConditionChip, NegotiableBadge } from "../../../components/ui/Badge";
import { InfoStrip } from "../../../components/ui/InfoStrip";
import { LinkButton } from "../../../components/ui/Button";
import { DateText, Price } from "../../../components/ui/Display";
import { FavoriteButton } from "../../../components/listings/FavoriteButton";
import { AdminReviewLink } from "../../../components/reports/AdminReviewLink";
import { ReportButton } from "../../../components/reports/ReportButton";
import reportStyles from "../../../components/reports/reports.module.css";
import { pageModeratable } from "../../../lib/admin/content-pages";
import { loadPublicListing, pageFavoriteMode } from "../../../lib/listings/pages";
import { routes } from "../../../lib/routes";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

const stripIcon = { size: 16, strokeWidth: 1.75, "aria-hidden": true, focusable: "false" } as const;

type Props = { params: Promise<{ id: string }> };

// The metadata and the page read the listing once per request.
const listingOf = cache((id: string) => loadPublicListing(id));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const listing = await listingOf((await params).id);
  return { title: listing === null ? t("errors.notFound.title") : listing.title };
}

export default async function ListingPage({ params }: Props) {
  const listing = await listingOf((await params).id);
  if (listing === null) notFound();
  const newTab = t("ui.newTab");
  const { seller } = listing;
  const own = listing.capabilities.disabled_reason === "own_content";

  const sold = listing.status === "sold";
  const manage = own ? (
    <InfoStrip
      tone="green"
      icon={<Store {...stripIcon} />}
      actions={
        <>
          <LinkButton href={routes.account.listings} variant="secondary" size="sm">
            {t("market.listing.manage")}
          </LinkButton>
          {sold && (
            <LinkButton href={routes.sellLike(listing.id)} variant="secondary" size="sm">
              {t("market.listing.publishLike")}
            </LinkButton>
          )}
        </>
      }
    >
      {t("market.listing.ownTitle")}
    </InfoStrip>
  ) : null;

  return (
    <article className={styles.page}>
      {/* DEC103: two columns from 768px, the images and the description under them at the start
          (right), the seller, the item and the actions at the end. On phones one column in the
          order: images, item, seller, actions, description (the columns are display: contents
          there, and each block has its order). */}
      <div className={styles.layout}>
        <div className={styles.startColumn}>
          <div className={styles.gallery}>
            <ImageGallery
              images={listing.images}
              title={listing.title}
              hasImages={listing.has_images}
              category={listing.category}
            />
          </div>
          <section className={styles.description} aria-labelledby="description-title">
            <h2 id="description-title">{t("market.listing.description")}</h2>
            <p>
              <SafeText text={listing.description} newTabLabel={newTab} />
            </p>
          </section>
        </div>
        <div className={styles.endColumn}>
          <section className={styles.seller} aria-labelledby="seller-title">
            <h2 id="seller-title" className="visually-hidden">
              {t("market.listing.sellerTitle")}
            </h2>
            <MemberSummary member={seller} />
          </section>
          <div className={styles.item}>
            {manage}
            {sold && (
              <InfoStrip icon={<CircleCheck {...stripIcon} />}>
                <strong>{t("market.listing.soldTitle")}</strong>
                {listing.sold_at !== null && (
                  <>
                    {t("ui.dot")}
                    {t("market.listing.soldOn")} <DateText value={listing.sold_at} />
                  </>
                )}
              </InfoStrip>
            )}
            <h1 className={styles.title}>
              <SafeText text={listing.title} newTabLabel={newTab} links={false} />
            </h1>
            <p className={styles.price}>
              <span className="visually-hidden">{t("market.listing.price")} </span>
              <Price halalas={listing.price_minor} />
              {listing.is_negotiable && <NegotiableBadge />}
            </p>
            <dl className={styles.facts} aria-label={t("market.listing.facts")}>
              <div>
                <dt>{t("market.listing.condition")}</dt>
                <dd>
                  <ConditionChip condition={listing.condition} />
                </dd>
              </div>
              <div>
                <dt>{t("market.listing.category")}</dt>
                <dd className={styles.category}>
                  <CategoryIcon category={listing.category.key} size={16} />
                  {listing.category.label_ar}
                </dd>
              </div>
              <div>
                <dt>{t("market.listing.published")}</dt>
                <dd>
                  <DateText value={listing.created_at} />
                </dd>
              </div>
            </dl>
          </div>
          <div className={styles.actions}>
            <ContactButton
              contextType="listing"
              contextId={listing.id}
              title={listing.title}
              canContact={listing.capabilities.can_contact}
              disabledReason={listing.capabilities.disabled_reason}
              returnTo={routes.listing(listing.id)}
            />
            {!own && (
              <FavoriteButton
                listingId={listing.id}
                title={listing.title}
                saved={listing.is_favorite === true}
                mode={await pageFavoriteMode()}
                returnTo={routes.listing(listing.id)}
                size="page"
              />
            )}
            {/* Task 7.2 (DEC110 k): «أبلغ عن الإعلان», a small line of its own, not for the owner. */}
            {!own && (
              <div className={reportStyles.row}>
                {/* Task 7.5 (DEC115 s): the panel instead, for a staff member who may act. */}
                {(await pageModeratable("listing", [listing.id])).has(listing.id) ? (
                  <AdminReviewLink type="listing" id={listing.id} />
                ) : (
                  <ReportButton
                    targetType="listing"
                    targetId={listing.id}
                    mode={await pageFavoriteMode()}
                    returnTo={routes.listing(listing.id)}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      <p>
        <LinkButton href={routes.market} variant="ghost" size="sm">
          {t("market.listing.browseMore")}
        </LinkButton>
      </p>
    </article>
  );
}
