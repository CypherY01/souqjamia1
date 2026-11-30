// Task 5.3 (DEC91 d): the text of an image message without text, in the inbox and for a pending
// message: «صورة», «صورتان» or «3 صور». A plain module, so server and client components share it.
import { formatNumber, t } from "@souq/i18n";

export function imageCountText(count: number): string {
  if (count === 1) return t("conversations.inbox.imagesOne");
  if (count === 2) return t("conversations.inbox.imagesTwo");
  return t("conversations.inbox.imagesMany", { count: formatNumber(count) });
}
