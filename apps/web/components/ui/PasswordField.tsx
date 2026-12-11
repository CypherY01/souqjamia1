"use client";

// A password field (task 3.2, item 8): a show/hide toggle and, for a new password, a notice past
// 72 UTF-8 bytes (DEC75: Arabic letters and emoji take more than one byte). DEC103 (task m2): the
// toggle is a small eye icon inside the field, named «إظهار كلمة المرور» or «إخفاء كلمة المرور»;
// the "x of 64" count is gone (one explanation or none). The rule is checkPassword from @souq/domain, the
// same as on the server (DEC32). The value is never trimmed or changed, and the browser does not
// cut it: the server rejects longer input. Uncontrolled, so a form reads it from FormData.
import { useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import { passwordHints } from "@souq/domain";
import { t } from "@souq/i18n";
import { describedBy, FieldFrame } from "./Field";
import styles from "./Field.module.css";

interface PasswordFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "id" | "className" | "type" | "maxLength" | "value"
> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  /** "new-password" for signup and reset, "current-password" for login and reauthentication. */
  autoComplete: "new-password" | "current-password";
  /** New passwords only: the byte notice past 72 bytes (DEC75). */
  showRules?: boolean;
}

export function PasswordField({
  id,
  label,
  hint,
  error,
  autoComplete,
  showRules = true,
  defaultValue,
  onChange,
  ...rest
}: PasswordFieldProps) {
  const initial = typeof defaultValue === "string" ? defaultValue : "";
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState(initial);
  const bytesId = `${id}-bytes`;
  const showBytes = showRules && passwordHints(value).tooManyBytes;
  const described = [describedBy(id, hint, error), showBytes ? bytesId : undefined]
    .filter(Boolean)
    .join(" ");
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error}>
      <div className={styles.passwordRow}>
        <input
          {...rest}
          id={id}
          type={visible ? "text" : "password"}
          defaultValue={defaultValue}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          dir="auto"
          className={styles.control}
          required
          aria-invalid={error !== undefined ? true : undefined}
          aria-describedby={described === "" ? undefined : described}
          onChange={(event) => {
            setValue(event.target.value);
            onChange?.(event);
          }}
        />
        <button
          type="button"
          className={styles.reveal}
          aria-label={visible ? t("ui.password.hide") : t("ui.password.show")}
          title={visible ? t("ui.password.hide") : t("ui.password.show")}
          aria-controls={id}
          onClick={() => {
            setVisible((shown) => !shown);
          }}
        >
          {visible ? (
            <EyeOff size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
          ) : (
            <Eye size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
          )}
        </button>
      </div>
      {showBytes && (
        <p id={bytesId} className={styles.notice}>
          {t("ui.password.tooManyBytes")}
        </p>
      )}
    </FieldFrame>
  );
}
