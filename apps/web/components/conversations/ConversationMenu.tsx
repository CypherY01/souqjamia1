"use client";
// Owner review of task wa (item 2): the conversation's ⋮ menu in its head, at every width, so
// «حظر هذا العضو» no longer sits beside the WhatsApp button. It holds:
//  - «محادثاتك الأخرى معه» (DEC104), when there are others: a link, which works without JavaScript
//    (the menu is a native <details>);
//  - the block (task 5.7, FR44, UC16, DEC95): «حظر هذا العضو» opens a dialog that explains the
//    effect before the block (no new messages, images or offers between the two; pending offers
//    cancelled for good; history readable; no notice; a pending deal stays; reporting stays,
//    DEC12, DEC39, DEC95); the blocker (blocked_by_me) has «رفع الحظر» with its own dialog (FR63:
//    nothing cancelled comes back). The blocker's state line is under the name in the head; the
//    blocked member never sees this state (DEC95 b).
// After the server's 204 the page's server part is read again (router.refresh()). The menu closes
// with Escape (focus back on ⋮), a press outside it, or a choice. Its buttons wait for hydration.
import { MoreVertical } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { t } from "@souq/i18n";
import { useRouter } from "next/navigation";
import { api } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import { routes } from "../../lib/routes";
import { Alert } from "../ui/Alert";
import { Button, iconButtonClassName } from "../ui/Button";
import dialogStyles from "../ui/Dialog.module.css";
import { blockProblem } from "./BlockControl";
import { BlockDialog } from "./BlockDialog";
import { ReportDialog } from "../reports/ReportDialog";
import { cx } from "../../lib/cx";
import styles from "./conversations.module.css";

export interface ConversationMenuProps {
  /** The other party's member id. */
  otherId: string;
  /** DEC95 b: the reader blocked the other party. */
  blockedByMe: boolean;
  /** DEC104: the reader has other conversations with this member. */
  otherChats: boolean;
  /** Task 7.2 (DEC110): the conversation's id, for «أبلغ عن المحادثة» (the menu's first item). */
  conversationId: string;
  /** The /dev/ui gallery only: no request. */
  preview?: boolean;
}

export function ConversationMenu({
  otherId,
  blockedByMe,
  otherChats,
  conversationId,
  preview = false,
}: ConversationMenuProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const blockRef = useRef<HTMLDialogElement>(null);
  const unblockRef = useRef<HTMLDialogElement>(null);
  const base = useId();
  const unblockTitle = `${base}-unblock`;

  // A press outside the open menu closes it.
  useEffect(() => {
    function outside(event: PointerEvent): void {
      const menu = menuRef.current;
      if (menu?.open === true && !menu.contains(event.target as Node)) menu.open = false;
    }
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
    };
  }, []);

  function closeMenu(): void {
    const menu = menuRef.current;
    if (menu !== null) menu.open = false;
  }

  async function change(method: "PUT" | "DELETE"): Promise<void> {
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
    <div className={styles.menuWrap}>
      <details
        ref={menuRef}
        className={styles.menu}
        data-conversation-menu=""
        onKeyDown={(event) => {
          if (event.key !== "Escape" || menuRef.current?.open !== true) return;
          closeMenu();
          menuRef.current.querySelector("summary")?.focus();
        }}
      >
        <summary className={cx(iconButtonClassName("ghost", "sm"), styles.menuButton)}>
          <MoreVertical size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
          <span className="visually-hidden">{t("conversations.conversation.menu")}</span>
        </summary>
        <div className={styles.menuPanel}>
          {/* Task 7.2 (FR43, DEC110 k): the first item; a block does not stop a report (DEC12). */}
          <ReportDialog
            targetType="conversation"
            targetId={conversationId}
            blockUserId={blockedByMe ? null : otherId}
            preview={preview}
            trigger={(open, ready) => (
              <button
                type="button"
                className={styles.menuItem}
                disabled={!ready}
                aria-haspopup="dialog"
                onClick={() => {
                  closeMenu();
                  open();
                }}
              >
                {t("reports.button.conversation")}
              </button>
            )}
          />
          {otherChats && (
            <Link href={routes.messagesWith(otherId)} className={styles.menuItem}>
              {t("conversations.conversation.otherChats")}
            </Link>
          )}
          <button
            type="button"
            className={styles.menuItem}
            disabled={!hydrated || busy}
            aria-haspopup="dialog"
            onClick={() => {
              closeMenu();
              (blockedByMe ? unblockRef : blockRef).current?.showModal();
            }}
          >
            {blockedByMe ? t("blocks.unblock.open") : t("blocks.block.open")}
          </button>
        </div>
      </details>

      <BlockDialog dialogRef={blockRef} busy={busy} onConfirm={() => void change("PUT")} />

      <dialog ref={unblockRef} className={dialogStyles.dialog} aria-labelledby={unblockTitle}>
        <h2 id={unblockTitle} className={dialogStyles.title}>
          {t("blocks.unblock.title")}
        </h2>
        <div className={dialogStyles.body}>
          <p>{t("blocks.unblock.body")}</p>
        </div>
        <div className={dialogStyles.actions}>
          <Button
            variant="primary"
            loading={busy}
            loadingLabel={t("blocks.unblock.submitting")}
            onClick={() => {
              unblockRef.current?.close();
              void change("DELETE");
            }}
          >
            {t("blocks.unblock.confirm")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              unblockRef.current?.close();
            }}
          >
            {t("blocks.unblock.cancel")}
          </Button>
        </div>
      </dialog>

      {problem !== null && (
        <div className={styles.menuProblem}>
          <Alert variant="danger" title={t("blocks.error.failed")} live>
            <p>{problem}</p>
          </Alert>
        </div>
      )}
    </div>
  );
}
