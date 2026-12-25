// Task 7.3: the words the admin report screens share. No "use client": server and client use it.
import type { enums } from "@souq/domain";
import { t } from "@souq/i18n";

/** DEC110 w: what the reporter saw, «إعلان: …», «محادثة مع …»; member text, shown as plain text. */
export function caseTargetText(type: enums.ReportTargetType, label: string | null): string {
  if (label === null) return t("admin.cases.label.none", { type: t(`admin.cases.type.${type}`) });
  return t(`admin.cases.label.${type}`, { label });
}

/**
 * Owner review of 7.4 (item 3): a report in a member's page. The page is already about the member,
 * so the link says the reason; content of theirs says its kind first, with the title of a listing
 * or a request: «إعلان: <العنوان> · <السبب>», «رسالة · <السبب>».
 */
export function accountReportText(
  type: enums.ReportTargetType,
  label: string | null,
  reason: enums.ReportReason,
): string {
  const reasonText = t(`reports.reason.${reason}.label`);
  if (type === "user") return reasonText;
  const titled = (type === "listing" || type === "wanted") && label !== null;
  return t("admin.account.reportLink", {
    target: titled ? caseTargetText(type, label) : t(`admin.cases.type.${type}`),
    reason: reasonText,
  });
}
