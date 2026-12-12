"use client";
// Task 6.1 (FR66, BR35, DEC33, DEC106, plan/screens.md): «سجّل البيعة», for the seller only and only
// when the conversation can take a deal (the page hides it otherwise, as the offer button, m2 item
// 6). One confirmation dialog with one explanation: the other party confirms within 7 days, then
// the listing becomes sold (or the request found) and reviews open; the site takes no payment.
//  - One Idempotency-Key per dialog until a deal is saved: a retry after a lost answer returns
//    the same deal (API066, 200), never a second one.
//  - The dialog restores focus to its trigger on close (chapter 02), and explains each refusal.
import { useRef, useState } from "react";
import { t } from "@souq/i18n";
import { api } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { Deal } from "../../lib/deals/deals";
import { routes } from "../../lib/routes";
import { Button } from "../ui/Button";
import { dealProblem } from "./DealCard";
import dialogStyles from "../ui/Dialog.module.css";
import styles from "./offers.module.css";

export interface DealDialogProps {
  conversationId: string;
  contextType: "listing" | "wanted";
  /** After a saved deal: the thread reads the new card. */
  onCreated?: (deal: Deal) => void;
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}

export function DealDialog({
  conversationId,
  contextType,
  onCreated,
  preview = false,
}: DealDialogProps) {
  const hydrated = useHydrated();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const key = useRef<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function create() {
    if (preview || sending) return;
    key.current ??= crypto.randomUUID();
    setProblem(null);
    setSending(true);
    const result = await api.request<Deal>(routes.api.deals, {
      method: "POST",
      body: { conversation_id: conversationId },
      idempotencyKey: key.current,
    });
    setSending(false);
    if (!result.ok) {
      setProblem(result.code === "STATE_CONFLICT" ? t("deals.error.exists") : dealProblem(result));
      return;
    }
    key.current = null;
    dialogRef.current?.close();
    onCreated?.(result.data);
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
        {t("deals.create.button")}
      </Button>
      <dialog
        ref={dialogRef}
        className={dialogStyles.dialog}
        aria-labelledby={`deal-title-${conversationId}`}
        onClose={() => {
          setProblem(null);
        }}
      >
        <h2 id={`deal-title-${conversationId}`} className={dialogStyles.title}>
          {t("deals.create.title")}
        </h2>
        <div className={styles.dialogForm}>
          <p>{contextType === "listing" ? t("deals.create.body") : t("deals.create.bodyWanted")}</p>
          {problem !== null && (
            <p className={styles.problem} role="alert">
              {problem}
            </p>
          )}
          <div className={dialogStyles.actions}>
            <Button
              type="button"
              variant="primary"
              loading={sending}
              loadingLabel={t("deals.actions.working")}
              onClick={() => void create()}
            >
              {t("deals.create.submit")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => dialogRef.current?.close()}>
              {t("deals.create.close")}
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
