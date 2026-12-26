// Task 7.5 (DEC115 n): display names that suggest the site or its administration, or that the
// site gives itself. The same rule as app.display_name_reserved() in
// 20261226100000_content_moderation.sql; tests/integration/reserved-names.test.ts compares the two.
// The whole name is compared after DEC67's normalization, without spaces and symbols, so a word
// inside another word or a real name such as «مشرف العتيبي» is never refused. Only the site's own
// name is refused wherever its two words follow each other. An existing account keeps its name.

/** Shown nowhere: the names as the owner approved them (DEC115 n). */
export const RESERVED_DISPLAY_NAMES: readonly string[] = [
  "سوق الجامعة",
  "souq jamia",
  "souq al jamia",
  "souqjamia1",
  "souqjamia1.com",
  "إدارة",
  "الإدارة",
  "إدارة الموقع",
  "إدارة السوق",
  "فريق الإدارة",
  "فريق الموقع",
  "المدير",
  "مدير الموقع",
  "مالك الموقع",
  "صاحب الموقع",
  "المشرف",
  "المشرفة",
  "المشرفون",
  "الإشراف",
  "مشرف الموقع",
  "مشرفة الموقع",
  "فريق الإشراف",
  "الدعم",
  "الدعم الفني",
  "دعم فني",
  "دعم الموقع",
  "فريق الدعم",
  "خدمة العملاء",
  "admin",
  "admins",
  "administrator",
  "administration",
  "site admin",
  "admin team",
  "moderator",
  "moderators",
  "site moderator",
  "moderation team",
  "support",
  "support team",
  "tech support",
  "technical support",
  "customer support",
  "customer service",
  "عضو سابق",
];

const range = (from: number, to: number): string =>
  `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`;
const chars = (...codes: number[]): string => String.fromCodePoint(...codes);

/** DEC67: what app.search_normalize() removes: tatweel, diacritics and invisible characters. */
const REMOVED = new RegExp(
  `[${chars(0x640, 0x670, 0xad, 0x61c, 0x180e, 0xfeff)}${range(0x64b, 0x652)}${range(0x200b, 0x200f)}${range(0x202a, 0x202e)}${range(0x2060, 0x2064)}${range(0x2066, 0x2069)}]`,
  "gu",
);
const ALEF = new RegExp(`[${chars(0x623, 0x625, 0x622, 0x671)}]`, "gu");

function normalized(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(REMOVED, "")
    .replace(ALEF, chars(0x627))
    .replaceAll(chars(0x649), chars(0x64a))
    .replaceAll(chars(0x629), chars(0x647))
    .replace(/[\u0660-\u0669]/g, (digit) => String((digit.codePointAt(0) ?? 0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String((digit.codePointAt(0) ?? 0) - 0x6f0));
}

const NOT_ALNUM = /[^\p{L}\p{N}]+/gu;
const keyOf = (name: string): string => normalized(name).replace(NOT_ALNUM, "");

const RESERVED = new Set(RESERVED_DISPLAY_NAMES.map(keyOf));
const SITE_WORDS = ` ${normalized("سوق الجامعة")} `;
/** «عضو» with exactly four digits: the name a reset gives (DEC115 y). */
const GIVEN = /^عضو[0-9]{4}$/u;

export function isReservedDisplayName(name: string): boolean {
  const key = keyOf(name);
  return (
    RESERVED.has(key) ||
    GIVEN.test(key) ||
    ` ${normalized(name).replace(NOT_ALNUM, " ")} `.includes(SITE_WORDS)
  );
}
