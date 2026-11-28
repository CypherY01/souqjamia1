// Task 4.7: the loading state of /profile/{id} (every screen has its own, plan/screens.md).
import { t } from "@souq/i18n";
import { LoadingState } from "../../../components/ui/States";

export default function Loading() {
  return <LoadingState label={t("profile.page.loading")} />;
}
