"use client";
// Task 6.1 (FR66, BR35, DEC16, DEC33, DEC56, DEC106 d, plan/screens.md): a deal card in the thread.
// Its state of now in words (never color alone), the confirmation deadline in Riyadh time, the
// completion time or the cancellation reason, and one fixed line: the site takes no payment.
//  - The buyer confirms (after a confirmation dialog: the listing becomes sold or the request
//    found, and a confirmation is final); either party cancels (after a dialog). Each press sends
//    API069 or API070 with the version shown; a 409 says the deal changed and the thread reads it
//    again. The reason of a cancellation comes from the server (DEC56).
//  - The owner's addition 2 (DEC106): in a blocked conversation the card keeps «أكّد» and «ألغِ»
//    only (the block stops messages, not a recorded deal, DEC39).
//  - Rendered on the server too: without JavaScript the card shows, its buttons wait (task 4.0).
import { useState } from "react";
import { dealBadge } from "@souq/domain";
import { formatDateTime, formatWait, t } from "@souq/i18n";
import { api, type ApiFailure } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { Deal, DealCard as DealCardData } from "../../lib/deals/deals";
import { routes } from "../../lib/routes";
import { Badge } from "../ui/Badge";
import { Button, LinkButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import styles from "./offers.module.css";

export interface DealCardProps {
  deal: DealCardData;
  meId: string;
  contextType: "listing" | "wanted";
  /** The new state after a confirmation or a cancellation here. */
  onChanged?: (deal: Deal) => void;
  /** A 409 or a past deadline: the deal changed elsewhere; the thread reads it again. */
  onStale?: () => void;
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}

export function dealProblem(failure: ApiFailure): string {
  switch (failure.code) {
    case "STATE_CONFLICT":
      return t("deals.error.conflict");
    case "DEADLINE_PASSED":
      return t("deals.error.deadline");
    case "CONTEXT_CLOSED":
      return t("deals.error.closed");
    case "BLOCKED":
      return t("deals.error.blocked");
    case "FORBIDDEN":
      return t("deals.error.party");
    case "NOT_FOUND":
      return t("deals.error.unavailable");
    case "RATE_LIMITED":
      return failure.retryAfter === null
        ? t("deals.error.failed")
        : t("deals.error.rateLimited", { wait: formatWait(failure.retryAfter) });
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("deals.error.account");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("deals.error.restricted");
    default:
      return t("deals.error.failed");
  }
}

type Action = "confirm" | "cancel";

export function DealCard({
  deal,
  meId,
  contextType,
  onChanged,
  onStale,
  preview = false,
}: DealCardProps) {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState<Action | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const buyer = deal.buyer_id === meId;
  const { can_confirm: canConfirm, can_cancel: canCancel } = deal.capabilities;

  async function act(action: Action) {
    if (preview || busy !== null) return;
    setBusy(action);
    setProblem(null);
    const result = await api.request<Deal>(
      action === "confirm" ? routes.api.dealConfirm(deal.id) : routes.api.dealCancel(deal.id),
      { method: "POST", body: { expected_version: deal.version } },
    );
    setBusy(null);
    if (!result.ok) {
      setProblem(dealProblem(result));
      if (result.code === "STATE_CONFLICT" || result.code === "DEADLINE_PASSED") onStale?.();
      return;
    }
    onChanged?.(result.data);
  }

  function confirmButton(action: Action) {
    const label = action === "confirm" ? t("deals.actions.confirm") : t("deals.actions.cancel");
    const variant = action === "confirm" ? "primary" : "secondary";
    if (!hydrated || preview) {
      return (
        <Button variant={variant} preparing={!hydrated} disabled={preview}>
          {label}
        </Button>
      );
    }
    return (
      <Dialog
        triggerLabel={label}
        triggerVariant={variant}
        title={
          action === "confirm" ? t("deals.actions.confirmTitle") : t("deals.actions.cancelTitle")
        }
        closeLabel={t("deals.actions.back")}
        actions={
          <Button
            variant={action === "confirm" ? "primary" : "danger"}
            loading={busy === action}
            loadingLabel={t("deals.actions.working")}
            onClick={(event) => {
              // Closes the Dialog (its form is method="dialog"), then acts.
              event.currentTarget.closest("dialog")?.close();
              void act(action);
            }}
          >
            {action === "confirm" ? t("deals.actions.confirmYes") : t("deals.actions.cancelYes")}
          </Button>
        }
      >
        <p>
          {action === "cancel"
            ? t("deals.actions.cancelBody")
            : contextType === "listing"
              ? t("deals.actions.confirmBody")
              : t("deals.actions.confirmWantedBody")}
        </p>
      </Dialog>
    );
  }

  return (
    <div className={styles.card} data-deal-status={dealBadge(deal.status, deal.cancel_reason)}>
      <div className={styles.head}>
        <p className={styles.title}>{t("deals.card.title")}</p>
        <Badge variant="neutral">
          {/* DEC107 a: «منتهية» for a deal cancelled with timeout. */}
          {t(`deals.card.status.${dealBadge(deal.status, deal.cancel_reason)}`)}
        </Badge>
      </div>
      {deal.status === "pending" && (
        <p>
          {buyer
            ? t("deals.card.pendingBuyer", { date: formatDateTime(deal.expires_at) })
            : t("deals.card.pendingSeller", { date: formatDateTime(deal.expires_at) })}
        </p>
      )}
      {deal.status === "pending" && buyer && !canConfirm && (
        <p className={styles.muted}>{t("deals.card.partyUnavailable")}</p>
      )}
      {deal.status === "completed" && deal.completed_at !== null && (
        <p>{t("deals.card.completedAt", { date: formatDateTime(deal.completed_at) })}</p>
      )}
      {deal.status === "cancelled" && deal.cancel_reason !== null && (
        <p>{t(`deals.card.cancelReason.${deal.cancel_reason}`)}</p>
      )}
      <p className={styles.notice}>{t("deals.card.noPayment")}</p>
      {/* Task 6.2 (FR47, DEC108): the review's way in, on the deal page. */}
      {deal.status === "completed" && (
        <div className={styles.actions}>
          {deal.capabilities.can_review ? (
            <LinkButton href={routes.account.deal(deal.id)} variant="primary">
              {t("reviews.card.review")}
            </LinkButton>
          ) : (
            <LinkButton href={routes.account.deal(deal.id)} variant="secondary">
              {t("reviews.card.details")}
            </LinkButton>
          )}
          {deal.reviewed_by_me && <p className={styles.muted}>{t("reviews.card.reviewed")}</p>}
          {deal.review_received && !deal.reviewed_by_me && (
            <p className={styles.muted}>{t("reviews.card.received")}</p>
          )}
        </div>
      )}
      {(canConfirm || canCancel) && (
        <div className={styles.actions}>
          {canConfirm && confirmButton("confirm")}
          {canCancel && confirmButton("cancel")}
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
