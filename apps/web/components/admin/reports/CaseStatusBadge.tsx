// Task m3 (DEC117): a case's status in the queue and the case's head; a new one stands out.
import type { enums } from "@souq/domain";
import { t } from "@souq/i18n";
import { Badge } from "../../ui/Badge";

export function CaseStatusBadge({ status }: { status: enums.ReportStatus }) {
  return (
    <Badge variant={status === "received" ? "negotiable" : "neutral"}>
      {t(`admin.cases.status.${status}`)}
    </Badge>
  );
}
