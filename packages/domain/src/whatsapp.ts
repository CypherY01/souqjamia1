// DEC105 (plan/task-wa.md): the seller's optional WhatsApp number. The number is checked for its
// country with libphonenumber-js's mobile metadata (a WhatsApp number is a mobile one) and kept
// in E.164; the country list is in Arabic, the most used countries first (DEC105 d), with no
// flags; the first message's title is cut safely (DEC105 g).
import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/mobile";
import { normalizeDigits } from "./digits.ts";

/** DEC105 i: successful number changes per member and hour. */
export const WHATSAPP_EDITS_PER_HOUR = 10;
/** DEC105 e: link requests per member and hour. */
export const WHATSAPP_LINKS_PER_HOUR = 30;
/** DEC105 g: the most code points of the title in the first message. */
export const WHATSAPP_TITLE_MAX = 60;
/** DEC105 d: the default country. */
export const WHATSAPP_DEFAULT_COUNTRY = "SA";
/** DEC105 d: «الأكثر استخداماً», in the owner's order. */
export const WHATSAPP_COMMON_COUNTRIES = [
  "SA",
  "EG",
  "YE",
  "SD",
  "JO",
  "SY",
  "PK",
  "IN",
  "AE",
  "KW",
  "BH",
  "QA",
  "OM",
] as const;
/** E.164 as the database CHECK has it. */
export const E164_PATTERN = /^\+[1-9][0-9]{7,14}$/;

export interface WhatsAppCountry {
  /** ISO 3166-1 alpha-2. */
  readonly code: string;
  readonly name: string;
  /** The calling code, digits only (966). */
  readonly callingCode: string;
}

export interface WhatsAppCountryList {
  readonly common: readonly WhatsAppCountry[];
  readonly others: readonly WhatsAppCountry[];
}

const KNOWN = new Set<string>(getCountries());

export function isWhatsAppCountry(code: string): code is CountryCode {
  return KNOWN.has(code);
}

/**
 * The country list of DEC105 d: the common group in its order, then every other country by its
 * Arabic name. `nameOf` is Intl.DisplayNames('ar', { type: 'region' }).of, given by the caller
 * (the server builds the list once, so the browser never renders other names than the server).
 */
export function whatsAppCountries(
  nameOf: (code: string) => string | undefined,
): WhatsAppCountryList {
  const entry = (code: CountryCode): WhatsAppCountry => ({
    code,
    name: nameOf(code) ?? code,
    callingCode: getCountryCallingCode(code),
  });
  const common = WHATSAPP_COMMON_COUNTRIES.map(entry);
  const commonSet = new Set<string>(WHATSAPP_COMMON_COUNTRIES);
  const collator = new Intl.Collator("ar");
  const others = getCountries()
    .filter((code) => !commonSet.has(code))
    .map(entry)
    .sort((a, b) => collator.compare(a.name, b.name) || a.code.localeCompare(b.code));
  return { common, others };
}

export type WhatsAppNumberError = "required" | "invalid" | "country";

export type WhatsAppNumberResult =
  | { readonly ok: true; readonly country: string; readonly e164: string }
  | { readonly ok: false; readonly error: WhatsAppNumberError };

/**
 * A typed number for its country: Arabic-Indic digits converted, spaces, dashes, dots and
 * brackets dropped, a national leading zero accepted. A number typed with its own + or 00 code
 * keeps the country of that code. Valid as a mobile number of that country, else "invalid".
 */
export function parseWhatsAppNumber(country: string, input: unknown): WhatsAppNumberResult {
  if (!isWhatsAppCountry(country)) return { ok: false, error: "country" };
  if (typeof input !== "string") return { ok: false, error: "required" };
  let text = normalizeDigits(input).replace(/[\s\-.()]/g, "");
  if (text === "") return { ok: false, error: "required" };
  if (text.startsWith("00")) text = `+${text.slice(2)}`;
  if (!/^\+?[0-9]+$/.test(text)) return { ok: false, error: "invalid" };
  const parsed = parsePhoneNumberFromString(text, country);
  if (parsed === undefined || !parsed.isValid() || parsed.country === undefined) {
    return { ok: false, error: "invalid" };
  }
  if (!E164_PATTERN.test(parsed.number)) return { ok: false, error: "invalid" };
  return { ok: true, country: parsed.country, e164: parsed.number };
}

/** Control, bidi and line characters dropped from the title (DEC105 g), by code point. */
function dropped(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x61c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x2028 && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/**
 * DEC105 g: the title for the first message: control and bidi characters and line breaks
 * dropped, spaces collapsed, at most WHATSAPP_TITLE_MAX code points (never half a surrogate
 * pair), with «…» when cut.
 */
export function whatsAppTitle(title: string): string {
  const clean = Array.from(title.normalize("NFC"), (char) =>
    dropped(char.codePointAt(0) ?? 0) ? " " : char,
  )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  const points = Array.from(clean);
  if (points.length <= WHATSAPP_TITLE_MAX) return clean;
  return `${points
    .slice(0, WHATSAPP_TITLE_MAX - 1)
    .join("")
    .trimEnd()}…`;
}

/** DEC105 e: the wa.me link for an E.164 number and the first message. */
export function whatsAppUrl(e164: string, message: string): string {
  if (!E164_PATTERN.test(e164)) throw new Error("whatsAppUrl: not an E.164 number");
  return `https://wa.me/${e164.slice(1)}?text=${encodeURIComponent(message)}`;
}

/**
 * A stored E.164 number as its owner types it in their country (owner review of task wa, item 5):
 * the national format with its trunk prefix, digits only (+966500000000 is 0500000000,
 * +201012345678 is 01012345678), which parseWhatsAppNumber reads back to the same number.
 */
export function nationalNumberOf(e164: string): string {
  const parsed = parsePhoneNumberFromString(e164);
  if (parsed === undefined) return e164.replace(/^\+/, "");
  return parsed.formatNational().replace(/\D/g, "");
}
