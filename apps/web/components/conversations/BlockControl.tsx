// Task 5.7 (DEC95): the message for a refused block or unblock, shared by the conversation's menu
// (ConversationMenu, owner review of task wa item 2) and the block list (BlocksList).
import { formatWait, t } from "@souq/i18n";
import type { ApiFailure } from "../../lib/client/api";

export function blockProblem(failure: ApiFailure): string {
  switch (failure.code) {
    case "RATE_LIMITED":
      return failure.retryAfter === null
        ? t("blocks.error.failed")
        : t("blocks.error.rateLimited", { wait: formatWait(failure.retryAfter) });
    case "NOT_FOUND":
    case "SELF_ACTION":
      return t("blocks.error.notFound");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("blocks.error.restricted");
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("blocks.error.account");
    default:
      return t("blocks.error.failed");
  }
}
