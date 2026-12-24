"use client";
// Task 7.2 (FR43, DEC110 k): «أبلغ عن …» on a listing, a wanted request and a review. A small
// secondary control with a flag icon and muted text, so it never competes with the page's main
// buttons. The page decides the mode (lib/favorites/mode.ts, the same rule as the favorite):
//  - member: opens the report dialog (ReportDialog);
//  - guest: a plain link to the login page that comes back here (works without JavaScript);
//  - none: a session that may not write (a recovery session, a restricted account): nothing.
// The page hides it from the target's owner.
import { Flag } from "lucide-react";
import Link from "next/link";
import { t } from "@souq/i18n";
import type { enums } from "@souq/domain";
import type { FavoriteMode } from "../../lib/favorites/mode";
import { routes } from "../../lib/routes";
import { ReportDialog } from "./ReportDialog";
import styles from "./reports.module.css";

export interface ReportButtonProps {
  targetType: enums.ReportTargetType;
  targetId: string;
  mode: FavoriteMode;
  /** The local path the guest's login comes back to. */
  returnTo: string;
  /** The visible text (defaults to the target type's «أبلغ عن …»). */
  label?: string;
  /** A longer name for screen readers (a review: whose review). */
  accessibleName?: string;
  preview?: boolean;
}

const flag = { size: 16, strokeWidth: 1.75, "aria-hidden": true, focusable: "false" } as const;

export function ReportButton({
  targetType,
  targetId,
  mode,
  returnTo,
  label,
  accessibleName,
  preview = false,
}: ReportButtonProps) {
  if (mode === "none") return null;
  const text = label ?? t(`reports.button.${targetType}`);
  if (mode === "guest") {
    const href = `${routes.login}?${new URLSearchParams({ next: returnTo }).toString()}`;
    return (
      <Link
        href={href}
        className={styles.trigger}
        aria-label={accessibleName}
        data-report-button=""
      >
        <Flag {...flag} />
        {text}
      </Link>
    );
  }
  return (
    <ReportDialog
      targetType={targetType}
      targetId={targetId}
      preview={preview}
      trigger={(open, ready) => (
        <button
          type="button"
          className={styles.trigger}
          aria-haspopup="dialog"
          aria-label={accessibleName}
          disabled={!ready}
          data-report-button=""
          onClick={open}
        >
          <Flag {...flag} />
          {text}
        </button>
      )}
    />
  );
}
