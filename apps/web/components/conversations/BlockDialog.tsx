"use client";
// Task 5.7 (FR44, UC16, DEC95): the block confirmation, which explains the effect before the
// block (no new messages, images or offers between the two; pending offers cancelled for good;
// history readable; no notice; a pending deal stays; reporting stays, DEC12, DEC39, DEC95).
// Shared by the conversation's ⋮ menu (ConversationMenu) and, from task 7.2, the report's
// confirmation «احظر هذا العضو أيضاً» (ReportDialog, DEC110 l). The caller owns the request.
import { useId, type RefObject } from "react";
import { t } from "@souq/i18n";
import { Button } from "../ui/Button";
import dialogStyles from "../ui/Dialog.module.css";

export interface BlockDialogProps {
  dialogRef: RefObject<HTMLDialogElement | null>;
  busy: boolean;
  /** «حظر»: the dialog is closed first, then the caller sends API062. */
  onConfirm: () => void;
}

export function BlockDialog({ dialogRef, busy, onConfirm }: BlockDialogProps) {
  const titleId = `${useId()}-block`;
  return (
    <dialog ref={dialogRef} className={dialogStyles.dialog} aria-labelledby={titleId}>
      <h2 id={titleId} className={dialogStyles.title}>
        {t("blocks.block.title")}
      </h2>
      <div className={dialogStyles.body}>
        <p>{t("blocks.block.effects")}</p>
        <ul>
          <li>{t("blocks.block.effectMessages")}</li>
          <li>{t("blocks.block.effectCancel")}</li>
          <li>{t("blocks.block.effectHistory")}</li>
          <li>{t("blocks.block.effectDeal")}</li>
          <li>{t("blocks.block.effectReport")}</li>
        </ul>
      </div>
      <div className={dialogStyles.actions}>
        <Button
          variant="danger"
          loading={busy}
          loadingLabel={t("blocks.block.submitting")}
          onClick={() => {
            dialogRef.current?.close();
            onConfirm();
          }}
        >
          {t("blocks.block.confirm")}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            dialogRef.current?.close();
          }}
        >
          {t("blocks.block.cancel")}
        </Button>
      </div>
    </dialog>
  );
}
