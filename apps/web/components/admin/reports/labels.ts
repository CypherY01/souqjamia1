// Task 7.3: the words the admin report screens share. No "use client": server and client use it.
import type { enums } from "@souq/domain";
import { t } from "@souq/i18n";

/** DEC110 w: what the reporter saw, «إعلان: …», «محادثة مع …»; member text, shown as plain text. */
export function caseTargetText(type: enums.ReportTargetType, label: string | null): string {
  if (label === null) return t("admin.cases.label.none", { type: t(`admin.cases.type.${type}`) });
  return t(`admin.cases.label.${type}`, { label });
}
