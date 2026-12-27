"use client";

// A multi-line field. DEC103 (one explanation or none): no counter; the field stops at the rule's
// limit itself (maxLength). The browser counts UTF-16 units, never fewer than the server's code
// points after NFC and trimming, so it stops at or before the limit; the server stays the authority.
import type { TextareaHTMLAttributes } from "react";
import { describedBy, FieldFrame } from "./Field";
import styles from "./Field.module.css";

interface TextAreaProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "id" | "className" | "maxLength"
> {
  id: string;
  label: string;
  /** The rule's limit (maxLength). */
  maxChars: number;
  hint?: string;
  error?: string;
  optional?: boolean;
  /** A few muted words after the label (FieldFrame). */
  note?: string;
}

export function TextArea({
  id,
  label,
  maxChars,
  hint,
  error,
  optional,
  note,
  ...rest
}: TextAreaProps) {
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error} optional={optional} note={note}>
      <textarea
        {...rest}
        id={id}
        maxLength={maxChars}
        className={styles.control}
        required={optional !== true}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(id, hint, error)}
      />
    </FieldFrame>
  );
}
