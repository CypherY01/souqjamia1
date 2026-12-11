// Money is integer halalas (SAR x 100). Never use floats, and never round silently (CLAUDE.md).
// DEC98: every amount is whole riyals, still stored as halalas (multiples of 100, a CHECK in the
// database). The listing price bound is parseListingPrice in listing.ts (task 4.2); the offer
// bound is parseOfferAmount in offers.ts (task 5.5).
import { normalizeDigits } from "./digits.ts";

export type ParseAmountError = "empty" | "invalid" | "too_many_decimals" | "too_large";

export type ParseAmountResult =
  | { readonly ok: true; readonly halalas: number }
  | { readonly ok: false; readonly error: ParseAmountError };

/** DEC98: halalas in one riyal; every stored amount is a multiple of it. */
export const MINOR_PER_RIYAL = 100;

/** More than any amount the rules allow (5,000,000 halalas), and far below unsafe integers. */
const MAX_RIYAL_DIGITS = 9;

/**
 * DEC98: parses an amount typed in whole riyals into halalas.
 * Accepts digits only: "350" and "٣٥٠" (DEC50). A decimal separator ("350.5", "٣٥٠٫٥", even
 * "350.00") is too_many_decimals, never rounded; a thousands separator, a sign or any other
 * character is invalid.
 */
export function parseAmount(input: string): ParseAmountResult {
  const text = normalizeDigits(input).trim().replaceAll("\u066b", "."); // Arabic decimal separator
  if (text === "") return { ok: false, error: "empty" };
  if (/^\d*\.\d*$/.test(text) && text !== ".") return { ok: false, error: "too_many_decimals" };
  if (!/^\d+$/.test(text)) return { ok: false, error: "invalid" };
  const whole = text.replace(/^0+(?=\d)/, "");
  if (whole.length > MAX_RIYAL_DIGITS) return { ok: false, error: "too_large" };
  return { ok: true, halalas: Number(whole) * MINOR_PER_RIYAL };
}

/** DEC98: the field code of an amount in halalas that is not whole riyals, else null. */
export function wholeRiyalsError(minor: number): "too_many_decimals" | null {
  return minor % MINOR_PER_RIYAL === 0 ? null : "too_many_decimals";
}
