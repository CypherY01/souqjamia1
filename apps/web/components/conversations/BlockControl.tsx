"use client";
// Task 5.7 (FR44, FR63, UC16, DEC95, plan/screens.md «قائمة المحادثة»): the block in a conversation.
//  - «حظر هذا العضو» opens a dialog that explains the effect before the block (UC16 step 1): no new
//    messages, images or offers between the two in any conversation; pending offers cancelled
//    for good (no meetups since DEC96); history readable; no notice; a pending deal stays;
//    reporting stays (DEC12, DEC39, DEC95).
//  - The blocker (blocked_by_me) sees «حظرتَ هذا العضو» and «رفع الحظر» with its own dialog (FR63:
//    nothing cancelled comes back; the other party's block stays). The blocked member never sees
//    this control's state: the page shows them the same neutral line as everyone (DEC95 b).
//  - After the server's 204 the page's server part is read again (router.refresh()).
//  - DEC103 (task m2): it sits in the conversation's one-line head: small buttons, and the
//    blocker's state as a short line instead of a box.
import { useState } from "react";
import { formatWait, t } from "@souq/i18n";
import { useRouter } from "next/navigation";
import { api, type ApiFailure } from "../../lib/client/api";
import { routes } from "../../lib/routes";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import styles from "./conversations.module.css";

export interface BlockControlProps {
  /** The other party's member id. */
  otherId: string;
  /** DEC95 b: the reader blocked the other party. */
  blockedByMe: boolean;
  /** The /dev/ui gallery only: no request. */
  preview?: boolean;
}

export function blockProblem(failure: ApiFailure): string {
  switch (failure.code) {
    case "RATE_LIMITED":
      return failure.retryAfter === null
        ? t("blocks.error.failed")
        : t("blocks.error.rateLimited", { wait: formatWait(failure.retryAfter) });
    case "NOT_FOUND":
    case "SELF_ACTION":
      return t("blocks.error.notFound");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("blocks.error.restricted");
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("blocks.error.account");
    default:
      return t("blocks.error.failed");
  }
}

export function BlockControl({ otherId, blockedByMe, preview = false }: BlockControlProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function change(method: "PUT" | "DELETE") {
    if (preview || busy) return;
    setBusy(true);
    setProblem(null);
    const result = await api.request(routes.api.block(otherId), { method });
    setBusy(false);
    if (!result.ok) {
      setProblem(blockProblem(result));
      return;
    }
    router.refresh();
  }

  return (
    <div className={styles.blockControl}>
      {blockedByMe ? (
        <>
          <p className={styles.blockedByMe}>{t("blocks.byMe.title")}</p>
          <Dialog
            triggerLabel={t("blocks.unblock.open")}
            triggerSize="sm"
            title={t("blocks.unblock.title")}
            closeLabel={t("blocks.unblock.cancel")}
            actions={
              <Button
                variant="primary"
                loading={busy}
                loadingLabel={t("blocks.unblock.submitting")}
                onClick={(event) => {
                  // Closes the Dialog (its form is method="dialog"), then acts.
                  event.currentTarget.closest("dialog")?.close();
                  void change("DELETE");
                }}
              >
                {t("blocks.unblock.confirm")}
              </Button>
            }
          >
            <p>{t("blocks.unblock.body")}</p>
          </Dialog>
        </>
      ) : (
        <Dialog
          triggerLabel={t("blocks.block.open")}
          triggerVariant="ghost"
          triggerSize="sm"
          title={t("blocks.block.title")}
          closeLabel={t("blocks.block.cancel")}
          actions={
            <Button
              variant="danger"
              loading={busy}
              loadingLabel={t("blocks.block.submitting")}
              onClick={(event) => {
                event.currentTarget.closest("dialog")?.close();
                void change("PUT");
              }}
            >
              {t("blocks.block.confirm")}
            </Button>
          }
        >
          <p>{t("blocks.block.effects")}</p>
          <ul>
            <li>{t("blocks.block.effectMessages")}</li>
            <li>{t("blocks.block.effectCancel")}</li>
            <li>{t("blocks.block.effectHistory")}</li>
            <li>{t("blocks.block.effectDeal")}</li>
            <li>{t("blocks.block.effectReport")}</li>
          </ul>
        </Dialog>
      )}
      {problem !== null && (
        <Alert variant="danger" title={t("blocks.error.failed")} live>
          <p>{problem}</p>
        </Alert>
      )}
    </div>
  );
}
