// DEC105: the WhatsApp components. The button as the buyer sees it (its press needs a real
// conversation, so here it only shows the refusal; E2E covers the link, tests/e2e/whatsapp.spec.ts),
// the preview of «حسابي», the two lines (the buyer before the seller replies, the seller), and the
// settings page empty and with a saved number (owner review of task wa, items 4 to 7: two cards,
// one switch, «احذف الرقم» with its confirmation; the gallery sends nothing).
import { WHATSAPP_DEFAULT_COUNTRY, whatsAppCountries } from "@souq/domain";
import { t } from "@souq/i18n";
import { WhatsAppSettings } from "../../account/whatsapp/WhatsAppSettings";
import { WhatsAppButton, WhatsAppPreview } from "../../../components/whatsapp/WhatsAppButton";
import styles from "./page.module.css";

const names = new Intl.DisplayNames("ar", { type: "region" });

export function WhatsAppGallery() {
  const countries = whatsAppCountries((code) => names.of(code));
  return (
    <div className={styles.stack}>
      <p>{t("dev.whatsapp.button")}</p>
      <WhatsAppButton conversationId="00000000-0000-4000-8000-0000000000e1" />
      <p>{t("dev.whatsapp.preview")}</p>
      <WhatsAppPreview />
      <p>{t("dev.whatsapp.lines")}</p>
      <p>{t("whatsapp.afterReply")}</p>
      <p>{t("whatsapp.shown")}</p>
      <p>{t("dev.whatsapp.formEmpty")}</p>
      <WhatsAppSettings
        initial={null}
        countries={countries}
        defaultCountry={WHATSAPP_DEFAULT_COUNTRY}
        preview
      />
      <p>{t("dev.whatsapp.formSaved")}</p>
      <WhatsAppSettings
        initial={{
          country: "EG",
          national_number: "01012345678",
          enabled: true,
          version: 3,
          updated_at: "2026-12-19T09:00:00Z",
        }}
        countries={countries}
        defaultCountry={WHATSAPP_DEFAULT_COUNTRY}
        preview
      />
    </div>
  );
}
