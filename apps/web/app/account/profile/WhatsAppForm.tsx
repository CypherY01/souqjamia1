"use client";

// DEC105 a, c, d, f (plan/task-wa.md): the member's optional WhatsApp number in «حسابي». The
// country list (Arabic names, «الأكثر استخداماً» first, no flags) comes from the server, so the
// browser never renders other names than the server did. The number is checked here with the
// server's own rule (parseWhatsAppNumber); API122 stays the authority.
//   Switching the button on asks first (DEC105 c: the number is revealed to whoever presses it,
//   and blocks and reports on the site do not reach WhatsApp); cancelling leaves it off.
//   200  saved or removed: the page's one message (ProfileFeedback) and the new version.
//   409  STATE_CONFLICT: changed elsewhere; show the current values before editing again.
//   422  the error under its field; 429 and anything else: the failure alert.
// Beside the switch, a preview of the button as the buyer sees it (owner's addition).
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type SubmitEvent } from "react";
import { parseWhatsAppNumber, type WhatsAppCountry, type WhatsAppCountryList } from "@souq/domain";
import { t } from "@souq/i18n";
import { FailureAlert } from "../../../components/auth/messages";
import { Alert } from "../../../components/ui/Alert";
import { Button } from "../../../components/ui/Button";
import { Checkbox, FieldFrame, TextField, describedBy } from "../../../components/ui/Field";
import { SubmitButton } from "../../../components/ui/SubmitButton";
import fieldStyles from "../../../components/ui/Field.module.css";
import dialogStyles from "../../../components/ui/Dialog.module.css";
import { WhatsAppPreview } from "../../../components/whatsapp/WhatsAppButton";
import { api, type ApiFailure } from "../../../lib/client/api";
import { routes } from "../../../lib/routes";
import type { WhatsAppData, WhatsAppSettings } from "../../../lib/whatsapp/whatsapp";
import { useProfileFeedback } from "./ProfileFeedback";
import styles from "./profile.module.css";

interface WhatsAppFormProps {
  initial: WhatsAppSettings | null;
  countries: WhatsAppCountryList;
  defaultCountry: string;
}

type Errors = Partial<Record<"country" | "number", string>>;

function textOf(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

// The calling code kept left to right inside the Arabic option text (U+2066 ... U+2069, built
// here: no invisible character in source files).
const LTR_ISOLATE = String.fromCharCode(0x2066);
const POP_ISOLATE = String.fromCharCode(0x2069);

function optionLabel(country: WhatsAppCountry): string {
  return t("whatsapp.settings.countryOption", {
    name: country.name,
    code: `${LTR_ISOLATE}+${country.callingCode}${POP_ISOLATE}`,
  });
}

function numberError(code: string): string {
  if (code === "required") return t("whatsapp.settings.required");
  if (code === "country") return t("whatsapp.settings.countryInvalid");
  return t("whatsapp.settings.invalid");
}

export function WhatsAppForm({ initial, countries, defaultCountry }: WhatsAppFormProps) {
  const router = useRouter();
  const { show } = useProfileFeedback();
  const [saved, setSaved] = useState<WhatsAppSettings | null>(initial);
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState<"save" | "remove" | null>(null);
  const warningRef = useRef<HTMLDialogElement>(null);
  const warningTitle = useId();
  // useId: the /dev/ui gallery shows the form twice on one page.
  const base = useId();
  const TITLE_ID = `${base}-title`;
  const COUNTRY_ID = `${base}-country`;
  const NUMBER_ID = `${base}-number`;
  const ENABLED_ID = `${base}-enabled`;

  function failure(result: ApiFailure): void {
    if (result.code === "STATE_CONFLICT") {
      show(
        <Alert variant="warning" title={t("whatsapp.settings.formError")} live>
          <p>{t("whatsapp.settings.conflict")}</p>
          <p>
            <a href={routes.account.profile}>{t("whatsapp.settings.reload")}</a>
          </p>
        </Alert>,
      );
      return;
    }
    if (result.code === "VALIDATION_FAILED") {
      const next: Errors = {};
      for (const item of result.fieldErrors) {
        if (item.field === "number" || item.field === "country") {
          next[item.field] = numberError(item.code);
        }
      }
      if (Object.keys(next).length > 0) {
        setErrors(next);
        document.getElementById(next.country === undefined ? NUMBER_ID : COUNTRY_ID)?.focus();
        return;
      }
    }
    show(<FailureAlert title={t("whatsapp.settings.formError")} failure={result} />);
  }

  async function send(
    body: Record<string, unknown>,
    action: "save" | "remove",
  ): Promise<WhatsAppSettings | null | undefined> {
    setSubmitting(action);
    const result = await api.request<WhatsAppData>(routes.api.whatsapp, { method: "PUT", body });
    setSubmitting(null);
    if (!result.ok) {
      failure(result);
      return undefined;
    }
    setSaved(result.data.whatsapp);
    router.refresh();
    return result.data.whatsapp;
  }

  async function onSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting !== null) return;
    const data = new FormData(event.currentTarget);
    const country = textOf(data.get("country"));
    const number = textOf(data.get("number"));
    const parsed = parseWhatsAppNumber(country, number);
    if (!parsed.ok) {
      const field = parsed.error === "country" ? "country" : "number";
      setErrors({ [field]: numberError(parsed.error) });
      document.getElementById(field === "country" ? COUNTRY_ID : NUMBER_ID)?.focus();
      return;
    }
    setErrors({});
    const next = await send(
      { country, number, enabled, expected_version: saved?.version ?? 0 },
      "save",
    );
    if (next !== undefined) {
      show(<Alert variant="success" title={t("whatsapp.settings.saved")} live />);
    }
  }

  async function remove(): Promise<void> {
    if (saved === null || submitting !== null) return;
    const next = await send({ number: null, expected_version: saved.version }, "remove");
    if (next === undefined) return;
    setEnabled(false);
    setErrors({});
    const input = document.getElementById(NUMBER_ID);
    if (input instanceof HTMLInputElement) input.value = "";
    show(<Alert variant="success" title={t("whatsapp.settings.removed")} live />);
  }

  const countryError = errors.country;
  return (
    <section className={styles.whatsappSection} aria-labelledby={TITLE_ID}>
      <h2 id={TITLE_ID}>{t("whatsapp.settings.title")}</h2>
      <p className={styles.intro}>{t("whatsapp.settings.intro")}</p>
      <form
        className={styles.form}
        method="post"
        noValidate
        data-whatsapp-form=""
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        <FieldFrame id={COUNTRY_ID} label={t("whatsapp.settings.country")} error={countryError}>
          <select
            id={COUNTRY_ID}
            name="country"
            className={fieldStyles.control}
            defaultValue={saved?.country ?? defaultCountry}
            required
            aria-invalid={countryError === undefined ? undefined : true}
            aria-describedby={describedBy(COUNTRY_ID, undefined, countryError)}
          >
            <optgroup label={t("whatsapp.settings.common")}>
              {countries.common.map((country) => (
                <option key={country.code} value={country.code}>
                  {optionLabel(country)}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("whatsapp.settings.others")}>
              {countries.others.map((country) => (
                <option key={country.code} value={country.code}>
                  {optionLabel(country)}
                </option>
              ))}
            </optgroup>
          </select>
        </FieldFrame>
        <TextField
          id={NUMBER_ID}
          name="number"
          type="tel"
          inputMode="tel"
          dir="ltr"
          autoComplete="tel-national"
          label={t("whatsapp.settings.number")}
          hint={t("whatsapp.settings.numberHint")}
          error={errors.number}
          defaultValue={saved?.national_number ?? ""}
          maxChars={40}
        />
        <Checkbox
          id={ENABLED_ID}
          name="enabled"
          label={t("whatsapp.settings.enabled")}
          checked={enabled}
          onChange={(event) => {
            const dialog = warningRef.current;
            if (event.currentTarget.checked && dialog !== null) {
              dialog.returnValue = "";
              dialog.showModal();
            } else {
              setEnabled(false);
            }
          }}
        />
        <p className={styles.hint} data-whatsapp-status="">
          {saved?.enabled === true
            ? t("whatsapp.settings.enabledOn")
            : t("whatsapp.settings.enabledOff")}
        </p>
        <figure className={styles.whatsappPreview}>
          <figcaption>{t("whatsapp.settings.preview")}</figcaption>
          <WhatsAppPreview />
          <p className={styles.hint}>{t("whatsapp.settings.previewNote")}</p>
        </figure>
        <div className={styles.whatsappActions}>
          <SubmitButton loading={submitting === "save"} loadingLabel={t("ui.loading")}>
            {t("whatsapp.settings.save")}
          </SubmitButton>
          {saved !== null && (
            <Button
              variant="ghost"
              loading={submitting === "remove"}
              loadingLabel={t("ui.loading")}
              onClick={() => {
                void remove();
              }}
            >
              {t("whatsapp.settings.remove")}
            </Button>
          )}
        </div>
      </form>
      <dialog
        ref={warningRef}
        className={dialogStyles.dialog}
        aria-labelledby={warningTitle}
        data-whatsapp-warning=""
        onClose={(event) => {
          setEnabled(event.currentTarget.returnValue === "confirm");
        }}
      >
        <h2 id={warningTitle} className={dialogStyles.title}>
          {t("whatsapp.settings.warningTitle")}
        </h2>
        <p className={dialogStyles.body}>{t("whatsapp.settings.warningBody")}</p>
        <div className={dialogStyles.actions}>
          <Button
            onClick={() => {
              warningRef.current?.close("confirm");
            }}
          >
            {t("whatsapp.settings.warningConfirm")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              warningRef.current?.close("cancel");
            }}
          >
            {t("whatsapp.settings.warningCancel")}
          </Button>
        </div>
      </dialog>
    </section>
  );
}
