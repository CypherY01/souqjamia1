"use client";

// DEC98 (task m1 item c): the amount field itself refuses anything that is not a digit. A typed
// comma, dot or other character is ignored, and a pasted text that holds one is refused whole, so
// a pasted 350.5 never turns into 3505. Western and Arabic-Indic digits pass (DEC50); the server
// still validates with parseAmount.
import type { ClipboardEvent, InputEvent, InputHTMLAttributes } from "react";

const DIGITS_ONLY = /^[0-9٠-٩۰-۹]*$/u;

export function isDigitsOnly(text: string): boolean {
  return DIGITS_ONLY.test(text);
}

export function AmountInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const { onBeforeInput, onPaste, ...rest } = props;
  return (
    <input
      {...rest}
      onBeforeInput={(event: InputEvent<HTMLInputElement>) => {
        const data = event.data;
        if (typeof data === "string" && !isDigitsOnly(data)) event.preventDefault();
        onBeforeInput?.(event);
      }}
      onPaste={(event: ClipboardEvent<HTMLInputElement>) => {
        if (!isDigitsOnly(event.clipboardData.getData("text").trim())) event.preventDefault();
        onPaste?.(event);
      }}
    />
  );
}
