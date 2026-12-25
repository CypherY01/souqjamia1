// Owner review of 7.4 (item 1): an account's state in the admin panel: suspended in the warning
// color, banned in the danger color, active neutral; the word is always there (never color
// alone). The members' list, a member's page and the case use it. No "use client".
import type { enums } from "@souq/domain";
import { t } from "@souq/i18n";
import { Badge, type BadgeVariant } from "../ui/Badge";

const VARIANT: Record<enums.AccountStatus, BadgeVariant> = {
  active: "neutral",
  suspended: "urgent",
  banned: "danger",
};

export function AccountStateBadge({ status }: { status: enums.AccountStatus }) {
  return (
    <span data-account-badge={status}>
      <Badge variant={VARIANT[status]}>{t(`admin.accounts.state.${status}`)}</Badge>
    </span>
  );
}
