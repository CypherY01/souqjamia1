// Task 7.3: the words the admin report screens share. No "use client": server and client use it.
import type { enums } from "@souq/domain";
import { t } from "@souq/i18n";

/** DEC110 w: what the reporter saw, «إعلان: …», «محادثة مع …»; member text, shown as plain text. */
export function caseTargetText(type: enums.ReportTargetType, label: string | null): string {
  if (label === null) return t("admin.cases.label.none", { type: t(`admin.cases.type.${type}`) });
  return t(`admin.cases.label.${type}`, { label });
}

/**
 * Owner review of 7.4 (item 3), DEC117: a report in a member's page, as a title and the reason
 * under it. The page is already about the member, so a report on them has the reason as its title.
 */
export function accountReportText(
  type: enums.ReportTargetType,
  label: string | null,
  reason: enums.ReportReason,
): { title: string; reason: string | null } {
  const reasonText = t(`reports.reason.${reason}.label`);
  return type === "user"
    ? { title: reasonText, reason: null }
    : { title: caseTargetText(type, label), reason: reasonText };
}
