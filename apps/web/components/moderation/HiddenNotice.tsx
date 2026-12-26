// Task 7.5 (DEC115 w): what the owner of a hidden listing or request sees in «إعلاناتي», «طلباتي» and
// the edit pages: the state in words, the reason they were told and the contact address. Never the
// staff's own reason or a hint of a report (BR17). No "use client": it works in both.
import type { enums } from "@souq/domain";
import { t } from "@souq/i18n";
import { Badge } from "../ui/Badge";

type Reason = enums.ReportReason | null;

/** An address read left to right inside the Arabic sentence (FSI ... PDI). */
export function isolatedContact(contactEmail: string): string {
  return `\u2068${contactEmail}\u2069`;
}

export function hiddenText(
  type: "listing" | "wanted",
  reason: Reason,
  contactEmail: string,
): string {
  const contact = isolatedContact(contactEmail);
  const group = type === "listing" ? "myListings.card" : "wanted.mine.card";
  return reason === null
    ? t(`${group}.hiddenNoReason`, { contact })
    : t(`${group}.hiddenBody`, { reason: t(`reports.reason.${reason}.label`), contact });
}

export function HiddenNotice({
  type,
  reason,
  contactEmail,
  className,
  noteClassName,
}: {
  type: "listing" | "wanted";
  reason: Reason;
  contactEmail: string;
  className: string | undefined;
  noteClassName: string | undefined;
}) {
  return (
    <div className={className} data-moderation-hidden="">
      <Badge variant="neutral">
        {type === "listing" ? t("myListings.card.hidden") : t("wanted.mine.card.hidden")}
      </Badge>
      <p className={noteClassName}>{hiddenText(type, reason, contactEmail)}</p>
    </div>
  );
}
