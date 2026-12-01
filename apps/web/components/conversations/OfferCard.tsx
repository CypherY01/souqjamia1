"use client";
// Task 5.5 (FR34, FR35, FR36, FR65, BR12, BR13, DEC93, plan/screens.md): an offer card in the
// thread. The amount, the reference at submission (the context card shows today's), the state of
// now in words (never color alone), the end or the decision time, the cancellation reason, and
// DEC93 g's fixed payment line: the site takes no payment, and acceptance reserves nothing.
//  - The seller accepts (after a confirmation with DEC93 g's acceptance text) or rejects; the
//    buyer withdraws. Each press sends API058 with the version shown and its own Idempotency-Key;
//    a 409 says the offer changed and asks the thread to read it again.
//  - Rendered on the server too: without JavaScript the card shows, its buttons wait (task 4.0).
import { useState } from "react";
import { allowedOfferActions, type OfferAction } from "@souq/domain";
import { formatDateTime, formatMoney, formatWait, t } from "@souq/i18n";
import { api, type ApiFailure } from "../../lib/client/api";
import type { Offer } from "../../lib/offers/offers";
import { routes } from "../../lib/routes";
import { SafeText } from "../text/SafeText";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Money } from "../ui/Display";
import { useHydrated } from "../../lib/client/use-hydrated";
import styles from "./offers.module.css";

export interface OfferCardProps {
  offer: Offer;
  /** The session member. */
  meId: string;
  /** The other party's display name (member text). */
  otherName: string;
  /**
   * Why an acceptance cannot be sent now (the context closed, the other party hidden), as text;
   * null when it can. Reject and withdraw stay possible.
   */
  acceptBlocked: string | null;
  /** The new state after a decision. */
  onChanged?: (offer: Offer) => void;
  /** A 409: the offer changed elsewhere; the thread reads it again. */
  onStale?: () => void;
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}

export function offerProblem(failure: ApiFailure): string {
  switch (failure.code) {
    case "STATE_CONFLICT":
      return t("offers.error.conflict");
    case "CONTEXT_CLOSED":
      return t("offers.error.closed");
    case "NOT_ALLOWED_FOR_CONTEXT":
      return t("offers.error.notAllowed");
    case "FORBIDDEN":
      return t("offers.error.party");
    case "NOT_FOUND":
      return t("offers.error.unavailable");
    case "RATE_LIMITED":
      return failure.retryAfter === null
        ? t("offers.error.failed")
        : t("offers.error.rateLimited", { wait: formatWait(failure.retryAfter) });
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("offers.error.account");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("offers.error.restricted");
    default:
      return t("offers.error.failed");
  }
}

export function OfferCard({
  offer,
  meId,
  otherName,
  acceptBlocked,
  onChanged,
  onStale,
  preview = false,
}: OfferCardProps) {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState<OfferAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = offer.buyer_id === meId;
  const actions = allowedOfferActions(offer.status, mine);
  const newTab = t("ui.newTab");

  async function act(action: OfferAction) {
    if (preview || busy !== null) return;
    setBusy(action);
    setProblem(null);
    const result = await api.request<Offer>(routes.api.offer(offer.id), {
      method: "PATCH",
      body: { action, expected_version: offer.version },
      idempotencyKey: crypto.randomUUID(),
    });
    setBusy(null);
    if (!result.ok) {
      setProblem(offerProblem(result));
      if (result.code === "STATE_CONFLICT" || result.code === "CONTEXT_CLOSED") onStale?.();
      return;
    }
    onChanged?.(result.data);
  }

  return (
    <div className={styles.card} data-offer-status={offer.status}>
      <div className={styles.head}>
        <p className={styles.title}>
          {mine ? (
            t("offers.card.fromYou")
          ) : (
            <SafeText
              text={t("offers.card.fromOther", { name: otherName })}
              newTabLabel={newTab}
              links={false}
            />
          )}
        </p>
        <Badge variant="neutral">{t(`offers.card.status.${offer.status}`)}</Badge>
      </div>
      <p>
        <span className={styles.muted}>{t("offers.card.amount")}</span>{" "}
        <span className={styles.amount}>
          <Money halalas={offer.amount_minor} />
        </span>
      </p>
      <p className={styles.muted}>
        {offer.reference_kind === "listing_price"
          ? t("offers.card.referenceListing", { amount: formatMoney(offer.reference_minor) })
          : t("offers.card.referenceWanted", { amount: formatMoney(offer.reference_minor) })}
      </p>
      {offer.status === "pending" ? (
        <p className={styles.muted}>
          {t("offers.card.expiresAt", { date: formatDateTime(offer.expires_at) })}
        </p>
      ) : (
        offer.responded_at !== null && (
          <p className={styles.muted}>
            {t("offers.card.respondedAt", { date: formatDateTime(offer.responded_at) })}
          </p>
        )
      )}
      {offer.status === "cancelled" && offer.cancel_reason !== null && (
        <p>{t(`offers.card.cancelReason.${offer.cancel_reason}`)}</p>
      )}
      <p className={styles.notice}>{t("offers.payment.card")}</p>
      {actions.length > 0 && (
        <div className={styles.actions}>
          {actions.includes("accept") &&
            (acceptBlocked !== null ? (
              <Button variant="primary" disabledReason={acceptBlocked}>
                {t("offers.actions.accept")}
              </Button>
            ) : hydrated && !preview ? (
              <Dialog
                triggerLabel={t("offers.actions.accept")}
                triggerVariant="primary"
                title={t("offers.actions.acceptTitle")}
                closeLabel={t("offers.actions.cancel")}
                actions={
                  <Button
                    loading={busy === "accept"}
                    loadingLabel={t("offers.actions.working")}
                    onClick={(event) => {
                      // Closes the Dialog (its form is method="dialog"), then acts.
                      event.currentTarget.closest("dialog")?.close();
                      void act("accept");
                    }}
                  >
                    {t("offers.actions.acceptConfirm")}
                  </Button>
                }
              >
                <p>
                  {t("offers.actions.acceptAmount", { amount: formatMoney(offer.amount_minor) })}
                </p>
                <p className={styles.notice}>{t("offers.payment.accept")}</p>
              </Dialog>
            ) : (
              <Button variant="primary" preparing={!hydrated} disabled={preview}>
                {t("offers.actions.accept")}
              </Button>
            ))}
          {actions.includes("reject") && (
            <Button
              variant="secondary"
              preparing={!hydrated}
              disabled={preview}
              loading={busy === "reject"}
              loadingLabel={t("offers.actions.working")}
              onClick={() => void act("reject")}
            >
              {t("offers.actions.reject")}
            </Button>
          )}
          {actions.includes("withdraw") && (
            <Button
              variant="secondary"
              preparing={!hydrated}
              disabled={preview}
              loading={busy === "withdraw"}
              loadingLabel={t("offers.actions.working")}
              onClick={() => void act("withdraw")}
            >
              {t("offers.actions.withdraw")}
            </Button>
          )}
        </div>
      )}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
