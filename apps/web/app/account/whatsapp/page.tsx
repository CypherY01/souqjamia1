// /account/whatsapp «واتساب» (task wa, DEC105, owner review item 4): the member's optional
// WhatsApp number and the buyer's button, on its own page in «حسابي» (not inside «تعديل الملف»:
// a private contact setting with its own warning and its own save, apart from the public profile).
// Read on the server through app.my_whatsapp() (API121, DEC77); the country list is Arabic names
// from Intl on the server, so the browser renders the same text. A member page: a guest goes to the
// login page and comes back, a restricted account to /restricted; a member who cannot write yet
// sees why and the way to «حسابي», and nothing else (task 8.1). Distinct states: the settings, and a failed read with a retry. The
// loading state is the root loading.tsx.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { WHATSAPP_DEFAULT_COUNTRY, whatsAppCountries } from "@souq/domain";
import { t } from "@souq/i18n";
import { log } from "@souq/log";
import { Alert } from "../../../components/ui/Alert";
import { LinkButton } from "../../../components/ui/Button";
import { ErrorState } from "../../../components/ui/States";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { appDb } from "../../../lib/db/app-client";
import { ApiError } from "../../../lib/http/errors";
import { traceIdOf } from "../../../lib/http/trace";
import { routes } from "../../../lib/routes";
import {
  whatsAppSettingsIn,
  type WhatsAppSettings as Settings,
} from "../../../lib/whatsapp/whatsapp";
import { WhatsAppSettings } from "./WhatsAppSettings";
import styles from "./whatsapp.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("whatsapp.settings.pageTitle") };

export default async function WhatsAppPage() {
  const auth = await requireMemberPage(routes.account.whatsapp);
  const denial = memberDenial(auth.state);
  // Task 8.1: app.my_whatsapp() refuses this member, so the page stops here, as the others do.
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={styles.page}>
        <h1>{t("whatsapp.settings.pageTitle")}</h1>
        <Alert variant="warning" title={t(`wanted.blocked.${denial}.title`)}>
          <p>
            {denial === "TERMS_NOT_ACKNOWLEDGED"
              ? t("wanted.blocked.TERMS_NOT_ACKNOWLEDGED.body")
              : t("whatsapp.settings.blocked")}
          </p>
        </Alert>
        <p className={styles.action}>
          <LinkButton href={routes.account.home}>{t("wanted.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const traceId = traceIdOf(await headers());

  let settings: Settings | null | undefined;
  try {
    settings = await appDb().withActor(auth.identity.claims, traceId, (tx) =>
      whatsAppSettingsIn(tx),
    );
  } catch (error) {
    log.error("whatsapp.settings_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    settings = undefined;
  }
  const regionNames = new Intl.DisplayNames("ar", { type: "region" });

  return (
    <div className={styles.page}>
      <h1>{t("whatsapp.settings.pageTitle")}</h1>
      <p className={styles.intro}>{t("whatsapp.settings.intro")}</p>
      {settings === undefined ? (
        <ErrorState
          title={t("whatsapp.settings.readErrorTitle")}
          body={t("whatsapp.settings.readErrorBody")}
          action={
            <LinkButton href={routes.account.whatsapp} variant="secondary">
              {t("whatsapp.settings.retry")}
            </LinkButton>
          }
        />
      ) : (
        <WhatsAppSettings
          initial={settings}
          countries={whatsAppCountries((code) => regionNames.of(code))}
          defaultCountry={WHATSAPP_DEFAULT_COUNTRY}
        />
      )}
      <p className={styles.back}>
        <a href={routes.account.home}>{t("whatsapp.settings.back")}</a>
      </p>
    </div>
  );
}
