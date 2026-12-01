"use client";
// Task 5.5 (FR33, FR34, BR09, DEC15, DEC50, DEC93, TC14, TC73, plan/screens.md): «أرسل عرض سعر»
// and its dialog: the reference (today's price or budget), the amount in riyals (Western or
// Arabic-Indic digits, at most two decimals, never rounded: parseOfferAmount), DEC93 g's payment
// line and the 72-hour lifetime. The form is method="post" with a SubmitButton (task 4.0).
//  - One client_message_id per offer (DEC93 d): kept for every retry of the same amount, so a
//    lost answer never saves it twice; a new amount takes a new id.
//  - The dialog restores focus to its trigger on close (chapter 02), and explains each refusal.
//  - When an offer cannot be sent now, the button stays disabled with the reason (FR33).
import { useRef, useState, type SubmitEvent } from "react";
import { parseOfferAmount } from "@souq/domain";
import { formatPrice, t } from "@souq/i18n";
import { api } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { Offer } from "../../lib/offers/offers";
import { routes } from "../../lib/routes";
import { Button } from "../ui/Button";
import { AmountField } from "../ui/Field";
import { SubmitButton } from "../ui/SubmitButton";
import { offerProblem } from "./OfferCard";
import dialogStyles from "../ui/Dialog.module.css";
import styles from "./offers.module.css";

export interface OfferDialogProps {
  conversationId: string;
  contextType: "listing" | "wanted";
  /** Today's price or budget, in halalas; null when there is none. */
  referenceMinor: number | null;
  /** The reason text when an offer cannot be sent now, else null. */
  disabledReason: string | null;
  /** After a saved offer: the thread reads the new card. */
  onSent?: (offer: Offer) => void;
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}

export function OfferDialog({
  conversationId,
  contextType,
  referenceMinor,
  disabledReason,
  onSent,
  preview = false,
}: OfferDialogProps) {
  const hydrated = useHydrated();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pending = useRef<{ clientId: string; amount: number } | null>(null);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  if (disabledReason !== null) {
    return (
      <Button variant="secondary" disabledReason={disabledReason}>
        {t("offers.send.button")}
      </Button>
    );
  }

  function close() {
    dialogRef.current?.close();
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (preview || sending) return;
    const parsed = parseOfferAmount(text);
    if (!parsed.ok) {
      setFieldError(t(`offers.amount.${parsed.error}`));
      return;
    }
    setFieldError(undefined);
    setProblem(null);
    if (pending.current === null || pending.current.amount !== parsed.halalas) {
      pending.current = { clientId: crypto.randomUUID(), amount: parsed.halalas };
    }
    setSending(true);
    const result = await api.request<Offer>(routes.api.conversationOffers(conversationId), {
      method: "POST",
      body: { amount_minor: parsed.halalas, client_message_id: pending.current.clientId },
    });
    setSending(false);
    if (!result.ok) {
      const amountCode = result.fieldErrors.find((error) => error.field === "amount_minor")?.code;
      if (result.code === "VALIDATION_FAILED" && amountCode !== undefined) {
        setFieldError(
          amountCode === "too_small" ? t("offers.amount.too_small") : t("offers.amount.too_large"),
        );
        return;
      }
      setProblem(
        result.code === "STATE_CONFLICT"
          ? t("offers.disabled.pending_offer_exists")
          : offerProblem(result),
      );
      return;
    }
    pending.current = null;
    setText("");
    close();
    onSent?.(result.data);
  }

  return (
    <>
      <Button
        variant="secondary"
        aria-haspopup="dialog"
        // Opening the dialog needs JavaScript: it waits for React (task 4.0).
        preparing={!hydrated}
        disabled={preview}
        onClick={() => dialogRef.current?.showModal()}
      >
        {t("offers.send.button")}
      </Button>
      <dialog
        ref={dialogRef}
        className={dialogStyles.dialog}
        aria-labelledby={`offer-title-${conversationId}`}
        // The native dialog returns focus to the button that opened it.
        onClose={() => {
          setProblem(null);
        }}
      >
        <h2 id={`offer-title-${conversationId}`} className={dialogStyles.title}>
          {t("offers.send.title")}
        </h2>
        <form method="post" className={styles.dialogForm} onSubmit={(event) => void submit(event)}>
          {referenceMinor !== null && (
            <p>
              <span className={styles.muted}>
                {contextType === "listing"
                  ? t("offers.send.referenceListing")
                  : t("offers.send.referenceWanted")}
              </span>{" "}
              <bdi>{formatPrice(referenceMinor)}</bdi>
            </p>
          )}
          <AmountField
            id={`offer-amount-${conversationId}`}
            name="amount"
            label={t("offers.send.amountLabel")}
            hint={t("offers.send.amountHint")}
            value={text}
            error={fieldError}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
          <p className={styles.notice}>{t("offers.payment.dialog")}</p>
          <p className={styles.muted}>{t("offers.send.lifetime")}</p>
          {problem !== null && (
            <p className={styles.problem} role="alert">
              {problem}
            </p>
          )}
          <div className={dialogStyles.actions}>
            <SubmitButton variant="primary" loading={sending}>
              {t("offers.send.submit")}
            </SubmitButton>
            <Button type="button" variant="ghost" onClick={close}>
              {t("offers.send.close")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
