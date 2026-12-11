// DEC103 (task m2): an Arabic file button instead of the browser's «Choose File / No file chosen»
// in every upload. The real <input type="file"> stays in the page, visually hidden but focusable
// (keyboard and screen readers reach it, and its label is the visible button); the button shows
// the focus ring with :focus-within. Without JavaScript it is still a plain file input in a form.
import type { InputHTMLAttributes, ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./FilePicker.module.css";

interface FilePickerProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "id" | "type" | "className" | "children"
> {
  id: string;
  /** The button's text, such as «اختر صوراً». */
  label: string;
  icon?: ReactNode;
  /** "button" (default) or a small square button holding the icon only (the chat). */
  look?: "button" | "icon";
}

export function FilePicker({
  id,
  label,
  icon,
  look = "button",
  disabled,
  ...rest
}: FilePickerProps) {
  return (
    <span className={cx(styles.picker, look === "icon" && styles.iconOnly)}>
      <input
        {...rest}
        id={id}
        type="file"
        disabled={disabled}
        className={cx("visually-hidden", styles.input)}
      />
      <label
        htmlFor={id}
        className={cx(styles.button, disabled === true && styles.disabled)}
        title={look === "icon" ? label : undefined}
      >
        {icon}
        <span className={look === "icon" ? "visually-hidden" : undefined}>{label}</span>
      </label>
    </span>
  );
}
