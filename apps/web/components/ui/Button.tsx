import Link from "next/link";
import { t } from "@souq/i18n";
import { useId, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./Button.module.css";

// dangerSecondary (owner review of task wa): a removal beside the main action, white with a red
// border and red text (as «حذف الحساب» in «حسابي»), so the main action stays the strongest.
export type ButtonVariant = "primary" | "secondary" | "danger" | "dangerSecondary" | "ghost";
/**
 * DEC103: lg (44px) for the page's primary action, md (40px) for an ordinary button, sm (32px)
 * inside cards, lists and filter rows.
 */
export type ButtonSize = "lg" | "md" | "sm";

export function buttonClassName(
  variant: ButtonVariant,
  fullWidth = false,
  size: ButtonSize = "md",
): string {
  return cx(styles.button, styles[variant], styles[size], fullWidth && styles.fullWidth);
}

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  /**
   * DEC103: a square button holding an icon only (the card's heart). Its name must come from
   * aria-label; a loading label is then read by screen readers only.
   */
  iconOnly?: boolean;
  /** While true the button is disabled and shows `loadingLabel` with a spinner. */
  loading?: boolean;
  loadingLabel?: string;
  /**
   * Task 4.0 (owner condition 2): the page is not interactive yet (SubmitButton, before React
   * hydrates). Disabled, with a spinner, the label kept, and «جارٍ التحميل» for screen readers.
   */
  preparing?: boolean;
  /**
   * Why the action is unavailable (`disabled_reason`, chapter 02). Disables the button and shows
   * the reason as text next to it, linked with aria-describedby.
   */
  disabledReason?: string;
  children: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  fullWidth = false,
  iconOnly = false,
  loading = false,
  loadingLabel,
  preparing = false,
  disabledReason,
  disabled,
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const reasonId = useId();
  const button = (
    <button
      {...rest}
      type={type}
      className={
        iconOnly ? iconButtonClassName(variant, size) : buttonClassName(variant, fullWidth, size)
      }
      disabled={disabled === true || loading || preparing || disabledReason !== undefined}
      aria-describedby={disabledReason === undefined ? rest["aria-describedby"] : reasonId}
      aria-busy={preparing && !loading ? true : undefined}
    >
      {loading ? (
        <>
          <span className={styles.spinner} aria-hidden="true" />
          {iconOnly ? (
            <span className="visually-hidden">{loadingLabel}</span>
          ) : (
            (loadingLabel ?? children)
          )}
        </>
      ) : preparing ? (
        <>
          {iconOnly ? null : <span className={styles.spinner} aria-hidden="true" />}
          {children} <span className="visually-hidden">{t("ui.loading")}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
  if (disabledReason === undefined) return button;
  return (
    <span className={styles.withReason}>
      {button}
      <span id={reasonId} className={styles.reason}>
        {disabledReason}
      </span>
    </span>
  );
}

interface LinkButtonProps extends Omit<ComponentProps<typeof Link>, "className"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

/** A navigation link that looks like a button. Navigation stays a link (no state change). */
export function LinkButton({
  variant = "primary",
  size = "md",
  fullWidth = false,
  ...rest
}: LinkButtonProps) {
  return <Link {...rest} className={buttonClassName(variant, fullWidth, size)} />;
}

export function iconButtonClassName(variant: ButtonVariant = "ghost", size: ButtonSize = "md") {
  return cx(styles.button, styles[variant], styles.icon, styles[size]);
}

interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "className" | "children" | "aria-label"
> {
  /** What the button does, read by screen readers (the icon alone shows nothing to them). */
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/** DEC103: a square button with an icon only; its name comes from `label` (aria-label). */
export function IconButton({
  label,
  icon,
  variant = "ghost",
  size = "md",
  type = "button",
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      title={label}
      className={iconButtonClassName(variant, size)}
    >
      {icon}
    </button>
  );
}
