// Task 8.3 (DEC121): signup is closed in Supabase, so /signup says it in place of the form.
import { t } from "@souq/i18n";
import { LinkButton } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/States";
import { routes } from "../../lib/routes";

export function SignupClosed() {
  return (
    <EmptyState
      headingLevel={1}
      title={t("auth.signup.closed.title")}
      body={t("auth.signup.closed.body")}
      action={<LinkButton href={routes.login}>{t("auth.signup.login")}</LinkButton>}
    />
  );
}
