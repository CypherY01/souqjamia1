// Task 7.5: the panel's words for a content's state now and its hiding.
import { enums, type ContentType } from "@souq/domain";
import { t } from "@souq/i18n";

/** «نشط», «مباع»…; null for a review, which has no state of its own. */
export function contentStatusText(type: ContentType, status: string | null): string | null {
  if (type === "listing") {
    const found = enums.ListingStatus.find((value) => value === status);
    return found === undefined ? null : t(`admin.contents.status.listing.${found}`);
  }
  if (type === "wanted") {
    const found = enums.WantedStatus.find((value) => value === status);
    return found === undefined ? null : t(`admin.contents.status.wanted.${found}`);
  }
  return null;
}
