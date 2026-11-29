// Task 5.1: the loading state of /messages/{id} (every screen has its own, plan/screens.md).
import { t } from "@souq/i18n";
import { LoadingState } from "../../../components/ui/States";

export default function Loading() {
  return <LoadingState label={t("conversations.conversation.loading")} />;
}
