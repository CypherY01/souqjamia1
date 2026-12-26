"use client";
// Task 7.2 (DEC110 k, owner edits 1 and 2): a ⋮ menu whose one item is «أبلغ عن …», as the
// conversation's menu (ConversationMenu): a native <details>, closed by Escape (focus back on ⋮),
// a press outside it, or the choice.
//  - variant "header": the public profile's head, next to «راسل البائع» (owner edit 1).
//  - variant "message": next to the time of the other party's message (owner edit 2): a muted
//    icon with a 44px touch area, always shown (touch and keyboard), that does not make the
//    bubble taller.
// A guest's item is a link to the login page that comes back (mode guest); mode none draws nothing.
import { MoreVertical } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import type { enums } from "@souq/domain";
import { t } from "@souq/i18n";
import type { FavoriteMode } from "../../lib/favorites/mode";
import { cx } from "../../lib/cx";
import { routes } from "../../lib/routes";
import { iconButtonClassName } from "../ui/Button";
import conversationStyles from "../conversations/conversations.module.css";
import { ReportDialog } from "./ReportDialog";
import styles from "./reports.module.css";

export interface ReportMenuProps {
  variant: "header" | "message";
  targetType: enums.ReportTargetType;
  targetId: string;
  /** The ⋮ button's name for screen readers. */
  menuLabel: string;
  /** The item: «أبلغ عن …». */
  itemLabel: string;
  mode: FavoriteMode;
  /** The local path the guest's login comes back to. */
  returnTo: string;
  /** DEC110 l: the member «احظر هذا العضو أيضاً» blocks; null: none. */
  blockUserId?: string | null;
  /** Task 7.5 (DEC115 s): the target's admin page, in place of the report, for its staff. */
  adminHref?: string | null;
  preview?: boolean;
}

export function ReportMenu({
  variant,
  targetType,
  targetId,
  menuLabel,
  itemLabel,
  mode,
  returnTo,
  blockUserId = null,
  adminHref = null,
  preview = false,
}: ReportMenuProps) {
  const menuRef = useRef<HTMLDetailsElement>(null);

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

  if (mode === "none") return null;

  function closeMenu(): void {
    const menu = menuRef.current;
    if (menu !== null) menu.open = false;
  }

  const message = variant === "message";
  const item = conversationStyles.menuItem;
  return (
    <details
      ref={menuRef}
      className={message ? styles.messageMenu : conversationStyles.menu}
      data-report-menu={variant}
      onToggle={(event) => {
        // Under the last message the panel would sit below the thread's scroll edge: bring it in
        // (owner review of 7.2, item 7).
        if (!message || !event.currentTarget.open) return;
        event.currentTarget.lastElementChild?.scrollIntoView({ block: "nearest" });
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || menuRef.current?.open !== true) return;
        closeMenu();
        menuRef.current.querySelector("summary")?.focus();
      }}
    >
      <summary
        className={
          message
            ? styles.messageMenuButton
            : cx(iconButtonClassName("ghost", "sm"), conversationStyles.menuButton)
        }
      >
        <MoreVertical size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
        <span className="visually-hidden">{menuLabel}</span>
      </summary>
      <div
        className={
          message ? styles.messageMenuPanel : cx(conversationStyles.menuPanel, styles.headerPanel)
        }
      >
        {adminHref !== null ? (
          <Link className={item} href={adminHref} prefetch={false} data-admin-review="user">
            {t("reports.button.admin")}
          </Link>
        ) : mode === "guest" ? (
          <Link
            className={item}
            href={`${routes.login}?${new URLSearchParams({ next: returnTo }).toString()}`}
          >
            {itemLabel}
          </Link>
        ) : (
          <ReportDialog
            targetType={targetType}
            targetId={targetId}
            blockUserId={blockUserId}
            preview={preview}
            trigger={(open, ready) => (
              <button
                type="button"
                className={item}
                disabled={!ready}
                aria-haspopup="dialog"
                onClick={() => {
                  closeMenu();
                  open();
                }}
              >
                {itemLabel}
              </button>
            )}
          />
        )}
      </div>
    </details>
  );
}
