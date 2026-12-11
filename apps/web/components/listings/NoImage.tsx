// DEC97 (task m1, item ب): the place of the image of a listing published without images, on the
// card, the listing page, «إعلاناتي» and the public profile: a calm surface with the category's
// icon in the middle. Never «الصور قيد التجهيز» (that is for images not copied yet). On a card it
// is decorative (the title and the details are the card's text); on the listing page it is one
// image whose name says the listing has no pictures.
import type { CatalogRef } from "../../lib/catalog";
import { t } from "@souq/i18n";
import { CategoryIcon } from "./CategoryIcon";
import styles from "./listings.module.css";

interface NoImageProps {
  category: Pick<CatalogRef, "key" | "label_ar">;
  compact?: boolean;
}

export function NoImage({ category, compact = false }: NoImageProps) {
  if (compact) {
    return (
      <div className={styles.noImageCompact} aria-hidden="true" data-testid="no-image">
        <CategoryIcon category={category.key} size={40} />
      </div>
    );
  }
  return (
    <div
      className={styles.noImage}
      role="img"
      aria-label={t("market.listing.noImagesLabel", { category: category.label_ar })}
      data-testid="no-image"
    >
      <CategoryIcon category={category.key} size={72} />
    </div>
  );
}
