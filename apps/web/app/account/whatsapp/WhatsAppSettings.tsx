"use client";

// DEC105 a, c, d, f (plan/task-wa.md) and the owner's review of task wa (items 4 to 7): the
// member's optional WhatsApp number, on its own page in «حسابي», in two cards:
//  - «رقمك»: the country (Arabic names from the server, «الأكثر استخداماً» first, no flags) and the
//    number, shown as it is typed in its country (item 5), saved with «حفظ الرقم»; «احذف الرقم» is
//    a secondary red button that asks first (items 7 and the owner's last review: «حفظ الرقم»
//    stays the strongest), and its confirmation is the solid danger button.
//  - «زر واتساب للمشتري»: one switch that shows its own state (item 6), saved at once; switching it
//    on asks first (DEC105 c: the number is revealed to whoever presses it, and blocks and reports
//    on the site do not reach WhatsApp). Without a saved number it waits, and says why. Beside it,
//    the button as the buyer sees it.
// API122 answers: 200 saved; 409 STATE_CONFLICT changed elsewhere (show the current values);
// 422 the error under its field; 429 and anything else the failure alert. One message at a time.
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { parseWhatsAppNumber, type WhatsAppCountry, type WhatsAppCountryList } from "@souq/domain";
import { t } from "@souq/i18n";
import { FailureAlert } from "../../../components/auth/messages";
import { Alert } from "../../../components/ui/Alert";
import { Button } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { FieldFrame, TextField, describedBy } from "../../../components/ui/Field";
import { SubmitButton } from "../../../components/ui/SubmitButton";
import fieldStyles from "../../../components/ui/Field.module.css";
import dialogStyles from "../../../components/ui/Dialog.module.css";
import switchStyles from "../../../components/notifications/preferences.module.css";
import { WhatsAppPreview } from "../../../components/whatsapp/WhatsAppButton";
import { api, type ApiFailure } from "../../../lib/client/api";
import { useHydrated } from "../../../lib/client/use-hydrated";
import { routes } from "../../../lib/routes";
import type { WhatsAppData, WhatsAppSettings as Settings } from "../../../lib/whatsapp/whatsapp";
import styles from "./whatsapp.module.css";

interface WhatsAppSettingsProps {
  initial: Settings | null;
  countries: WhatsAppCountryList;
  defaultCountry: string;
  /** The account cannot save yet (unconfirmed email, new policy versions): API122 refuses it. */
  blocked?: boolean;
  /** The /dev/ui gallery only: no request. */
  preview?: boolean;
}

type Errors = Partial<Record<"country" | "number", string>>;
type Busy = "save" | "remove" | "switch" | null;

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

export function WhatsAppSettings({
  initial,
  countries,
  defaultCountry,
  blocked = false,
  preview = false,
}: WhatsAppSettingsProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [saved, setSaved] = useState<Settings | null>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<ReactNode>(null);
  const warningRef = useRef<HTMLDialogElement>(null);
  const base = useId();
  const ids = {
    form: `${base}-form`,
    number: `${base}-number`,
    country: `${base}-country`,
    numberTitle: `${base}-number-title`,
    switchTitle: `${base}-switch-title`,
    switch: `${base}-switch`,
    switchReason: `${base}-switch-reason`,
    warning: `${base}-warning`,
  };

  function failure(result: ApiFailure): void {
    if (result.code === "STATE_CONFLICT") {
      setMessage(
        <Alert variant="warning" title={t("whatsapp.settings.formError")} live>
          <p>{t("whatsapp.settings.conflict")}</p>
          <p>
            <a href={routes.account.whatsapp}>{t("whatsapp.settings.reload")}</a>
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
        document.getElementById(next.country === undefined ? ids.number : ids.country)?.focus();
        return;
      }
    }
    setMessage(<FailureAlert title={t("whatsapp.settings.formError")} failure={result} />);
  }

  /** One PUT; the new settings, or undefined after a refusal (already shown). */
  async function send(
    body: Record<string, unknown>,
    action: Exclude<Busy, null>,
  ): Promise<Settings | null | undefined> {
    setBusy(action);
    setMessage(null);
    if (preview) {
      setBusy(null);
      const country = typeof body.country === "string" ? body.country : defaultCountry;
      const next =
        body.number === null
          ? null
          : {
              country,
              national_number: typeof body.number === "string" ? body.number : "",
              enabled: body.enabled === true,
              version: (saved?.version ?? 0) + 1,
              updated_at: new Date().toISOString(),
            };
      setSaved(next);
      return next;
    }
    const result = await api.request<WhatsAppData>(routes.api.whatsapp, { method: "PUT", body });
    setBusy(null);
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
    if (busy !== null) return;
    const data = new FormData(event.currentTarget);
    const country = textOf(data.get("country"));
    const number = textOf(data.get("number"));
    const parsed = parseWhatsAppNumber(country, number);
    if (!parsed.ok) {
      const field = parsed.error === "country" ? "country" : "number";
      setErrors({ [field]: numberError(parsed.error) });
      document.getElementById(field === "country" ? ids.country : ids.number)?.focus();
      return;
    }
    setErrors({});
    const next = await send(
      { country, number, enabled: saved?.enabled ?? false, expected_version: saved?.version ?? 0 },
      "save",
    );
    if (next !== undefined) {
      setMessage(<Alert variant="success" title={t("whatsapp.settings.saved")} live />);
    }
  }

  async function setEnabled(enabled: boolean): Promise<void> {
    if (saved === null || busy !== null) return;
    const next = await send(
      {
        country: saved.country,
        number: saved.national_number,
        enabled,
        expected_version: saved.version,
      },
      "switch",
    );
    if (next !== undefined) {
      setMessage(
        <Alert
          variant="success"
          title={enabled ? t("whatsapp.settings.switchedOn") : t("whatsapp.settings.switchedOff")}
          live
        />,
      );
    }
  }

  async function remove(): Promise<void> {
    if (saved === null || busy !== null) return;
    const next = await send({ number: null, expected_version: saved.version }, "remove");
    if (next === undefined) return;
    setErrors({});
    const input = document.getElementById(ids.number);
    if (input instanceof HTMLInputElement) input.value = "";
    setMessage(<Alert variant="success" title={t("whatsapp.settings.removed")} live />);
  }

  const on = saved?.enabled === true;
  const switchDisabled = !hydrated || blocked || saved === null || busy !== null;
  return (
    <div className={styles.settings} data-whatsapp-settings="">
      {message !== null && <div className={styles.message}>{message}</div>}

      <section className={styles.card} aria-labelledby={ids.numberTitle}>
        <h2 id={ids.numberTitle} className={styles.cardTitle}>
          {t("whatsapp.settings.numberTitle")}
        </h2>
        <form
          id={ids.form}
          className={styles.form}
          method="post"
          noValidate
          data-whatsapp-form=""
          onSubmit={(event) => {
            void onSubmit(event);
          }}
        >
          <FieldFrame
            id={ids.country}
            label={t("whatsapp.settings.country")}
            error={errors.country}
          >
            <select
              id={ids.country}
              name="country"
              className={fieldStyles.control}
              defaultValue={saved?.country ?? defaultCountry}
              required
              aria-invalid={errors.country === undefined ? undefined : true}
              aria-describedby={describedBy(ids.country, undefined, errors.country)}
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
            id={ids.number}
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
        </form>
        {/* Outside the form: the confirmation is a <dialog> with its own form (no nested forms). */}
        <div className={styles.actions}>
          <SubmitButton
            form={ids.form}
            loading={busy === "save"}
            loadingLabel={t("ui.loading")}
            disabled={blocked}
          >
            {t("whatsapp.settings.save")}
          </SubmitButton>
          {saved !== null && (
            <Dialog
              triggerLabel={t("whatsapp.settings.remove")}
              triggerVariant="dangerSecondary"
              title={t("whatsapp.settings.removeTitle")}
              closeLabel={t("whatsapp.settings.removeCancel")}
              actions={
                <Button
                  variant="danger"
                  loading={busy === "remove"}
                  loadingLabel={t("ui.loading")}
                  onClick={(event) => {
                    event.currentTarget.closest("dialog")?.close();
                    void remove();
                  }}
                >
                  {t("whatsapp.settings.removeConfirm")}
                </Button>
              }
            >
              <p>{t("whatsapp.settings.removeBody")}</p>
            </Dialog>
          )}
        </div>
      </section>

      <section className={styles.card} aria-labelledby={ids.switchTitle}>
        <h2 id={ids.switchTitle} className={styles.cardTitle}>
          {t("whatsapp.settings.switchTitle")}
        </h2>
        <div className={switchStyles.switchRow}>
          <label htmlFor={ids.switch}>{t("whatsapp.settings.switchLabel")}</label>
          <span className={styles.switchState}>
            {/* The state in words beside the knob (never color alone); the switch says it too. */}
            <span aria-hidden="true" data-whatsapp-state="">
              {on ? t("whatsapp.settings.switchOn") : t("whatsapp.settings.switchOff")}
            </span>
            <span className={switchStyles.switch}>
              <input
                id={ids.switch}
                type="checkbox"
                role="switch"
                className={switchStyles.input}
                checked={on}
                disabled={switchDisabled}
                aria-busy={busy === "switch" ? true : undefined}
                aria-describedby={saved === null ? ids.switchReason : undefined}
                onChange={(event) => {
                  if (event.currentTarget.checked) {
                    const dialog = warningRef.current;
                    if (dialog === null) return;
                    dialog.returnValue = "";
                    dialog.showModal();
                  } else {
                    void setEnabled(false);
                  }
                }}
              />
              <span className={switchStyles.track} aria-hidden="true" />
            </span>
          </span>
        </div>
        {saved === null && (
          <p id={ids.switchReason} className={styles.note}>
            {t("whatsapp.settings.switchNeedsNumber")}
          </p>
        )}
        <figure className={styles.preview}>
          <figcaption>{t("whatsapp.settings.preview")}</figcaption>
          <WhatsAppPreview />
          <p className={styles.note}>{t("whatsapp.settings.previewNote")}</p>
        </figure>
      </section>

      <dialog
        ref={warningRef}
        className={dialogStyles.dialog}
        aria-labelledby={ids.warning}
        data-whatsapp-warning=""
        onClose={(event) => {
          if (event.currentTarget.returnValue === "confirm") void setEnabled(true);
        }}
      >
        <h2 id={ids.warning} className={dialogStyles.title}>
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
    </div>
  );
}
