// Task 4.6 (FR25 to FR27, UC08, UC09, BR37, DEC18, DEC19, DEC87, RL05): the wanted request rules
// shared by the server and the pages. The database has the same values in
// 20261128120000_wanted_requests.sql (the CHECKs and the app functions), and
// tests/integration/wanted.test.ts compares them.
import { CategoryKey, type WantedStatus } from "./enums.ts";
import {
  parseDescriptionText,
  parseTitleText,
  type ListingFieldError,
  type ListingTextResult,
} from "./listing.ts";
import { MARKET_QUERY_RAW_MAX } from "./market.ts";
import { parseAmount, type ParseAmountError } from "./money.ts";
import { countChars, normalizeText } from "./text.ts";

/** UC08, DEC18: code points after NFC and trim. */
export const WANTED_TITLE_MIN = 5;
export const WANTED_TITLE_MAX = 100;
export const WANTED_DESCRIPTION_MIN = 10;
export const WANTED_DESCRIPTION_MAX = 1000;
/** DEC18, TC37: null (no stated budget) or 0 (a free item) to 50,000 riyals, in halalas. */
export const WANTED_BUDGET_MAX_MINOR = 5_000_000;
/** RL05: active wanted requests per member. */
export const WANTED_ACTIVE_MAX = 20;
/** DEC18: the first end of a request. */
export const WANTED_INITIAL_DAYS = 60;
/** DEC19: one reopening within this many days of the first closure... */
export const WANTED_REOPEN_WINDOW_DAYS = 30;
/** ...and never active after this day from creation (BR37). */
export const WANTED_LIFETIME_DAYS = 90;
/** DEC87: successful edits (API046) per member per hour. */
export const WANTED_EDITS_PER_HOUR = 30;
/** The latest requests on the home page (chapter 02, item 4). */
export const HOME_WANTED_COUNT = 4;

export const WANTED_ACTIONS = ["found", "close", "reopen"] as const;
export type WantedAction = (typeof WANTED_ACTIONS)[number];

/** API044's tabs, in display order; the active one is the default. */
export const MY_WANTED_TABS = [
  "active",
  "found",
  "closed",
] as const satisfies readonly WantedStatus[];
export const DEFAULT_MY_WANTED_TAB: WantedStatus = "active";

/** UC08: the title, normalized (NFC, outer trim). `value` is what gets stored. */
export function parseWantedTitle(input: string): ListingTextResult {
  return parseTitleText(input, WANTED_TITLE_MIN, WANTED_TITLE_MAX);
}

/** UC08: the description, line breaks kept. `value` is what gets stored. */
export function parseWantedDescription(input: string): ListingTextResult {
  return parseDescriptionText(input, WANTED_DESCRIPTION_MIN, WANTED_DESCRIPTION_MAX);
}

/** The three budget choices of the form: none, a free item, or an amount (plan/screens.md). */
export const BUDGET_KINDS = ["none", "free", "amount"] as const;
export type BudgetKind = (typeof BUDGET_KINDS)[number];

export type WantedBudgetResult =
  | { readonly ok: true; readonly budget: number | null }
  | { readonly ok: false; readonly error: ParseAmountError | "too_small" };

/**
 * DEC18, DEC50, TC37: the budget of the form. "none" is null, "free" is 0; an amount is typed in
 * riyals (Western or Arabic-Indic digits), more than zero, at most two decimals and 50,000
 * riyals, never rounded (zero is the separate "free" choice).
 */
export function parseWantedBudget(kind: BudgetKind, amount: string): WantedBudgetResult {
  if (kind === "none") return { ok: true, budget: null };
  if (kind === "free") return { ok: true, budget: 0 };
  const parsed = parseAmount(amount);
  if (!parsed.ok) return parsed;
  if (parsed.halalas === 0) return { ok: false, error: "too_small" };
  if (parsed.halalas > WANTED_BUDGET_MAX_MINOR) return { ok: false, error: "too_large" };
  return { ok: true, budget: parsed.halalas };
}

/** The form's choice for a stored budget. */
export function budgetKindOf(budget: number | null): BudgetKind {
  if (budget === null) return "none";
  return budget === 0 ? "free" : "amount";
}

/** The text fields of WantedInput after the structure check. */
export interface WantedTextValues {
  readonly title?: string;
  readonly description?: string;
}

/** The text rules on the fields that were sent, every problem at once; empty means valid. */
export function wantedFieldErrors(input: WantedTextValues): ListingFieldError[] {
  const errors: ListingFieldError[] = [];
  if (input.title !== undefined) {
    const title = parseWantedTitle(input.title);
    if (!title.ok) errors.push({ field: "title", code: title.error });
  }
  if (input.description !== undefined) {
    const description = parseWantedDescription(input.description);
    if (!description.ok) errors.push({ field: "description", code: description.error });
  }
  return errors;
}

/** The lifecycle fields of an OwnerWanted, the state now as the server computed it. */
export interface WantedLifecycle {
  readonly status: WantedStatus;
  readonly reopen_available_until: string | null;
  readonly moderation_hidden: boolean;
}

/** FR27: an edit needs an active request that moderation has not hidden. */
export function canEditWanted(item: WantedLifecycle): boolean {
  return item.status === "active" && !item.moderation_hidden;
}

/**
 * FR27, DEC19, DEC87: the actions the requester may take now (`now` in ms). Hidden by moderation:
 * none. Active: found or close. Found or closed: reopen, once, before its deadline.
 */
export function allowedWantedActions(item: WantedLifecycle, now: number): WantedAction[] {
  if (item.moderation_hidden) return [];
  if (item.status === "active") return ["found", "close"];
  return item.reopen_available_until !== null && now < Date.parse(item.reopen_available_until)
    ? ["reopen"]
    : [];
}

const DAY_MS = 86_400_000;

/** DEC19: the end of the reopening window from the first closure and creation (ISO text). */
export function wantedReopenDeadline(firstClosedAt: string, createdAt: string): string {
  return new Date(
    Math.min(
      Date.parse(firstClosedAt) + WANTED_REOPEN_WINDOW_DAYS * DAY_MS,
      Date.parse(createdAt) + WANTED_LIFETIME_DAYS * DAY_MS,
    ),
  ).toISOString();
}

/** DEC19: the new end of a request reopened at `reopenedAt`. */
export function wantedReopenedExpiry(reopenedAt: string, createdAt: string): string {
  return new Date(
    Math.min(
      Date.parse(reopenedAt) + WANTED_REOPEN_WINDOW_DAYS * DAY_MS,
      Date.parse(createdAt) + WANTED_LIFETIME_DAYS * DAY_MS,
    ),
  ).toISOString();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WantedFilters {
  /** NFC and trimmed, as typed; the database normalizes it (DEC67). Null without a query. */
  q: string | null;
  category: (typeof CategoryKey)[number] | null;
  location: string | null;
  /** true: urgent only; false: not urgent; null: both. */
  urgent: boolean | null;
}

export interface WantedParamError {
  field: "q" | "category" | "location" | "urgent";
  code: "too_big" | "invalid_value" | "invalid_format";
}

export type WantedParamsResult =
  { ok: true; filters: WantedFilters } | { ok: false; errors: WantedParamError[] };

function value(params: URLSearchParams, name: string): string | null {
  const raw = params.get(name);
  if (raw === null) return null;
  const text = normalizeText(raw);
  return text === "" ? null : text;
}

/** The filters of API042 and of the /wanted URL (FR25). Every problem at once. */
export function parseWantedParams(params: URLSearchParams): WantedParamsResult {
  const errors: WantedParamError[] = [];
  const q = value(params, "q");
  if (q !== null && countChars(q) > MARKET_QUERY_RAW_MAX) {
    errors.push({ field: "q", code: "too_big" });
  }
  const category = value(params, "category");
  if (category !== null && !(CategoryKey as readonly string[]).includes(category)) {
    errors.push({ field: "category", code: "invalid_value" });
  }
  const location = value(params, "location");
  if (location !== null && !UUID.test(location)) {
    errors.push({ field: "location", code: "invalid_format" });
  }
  const urgent = value(params, "urgent");
  if (urgent !== null && urgent !== "true" && urgent !== "false") {
    errors.push({ field: "urgent", code: "invalid_value" });
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    filters: {
      q,
      category: category as WantedFilters["category"],
      location: location === null ? null : location.toLowerCase(),
      urgent: urgent === null ? null : urgent === "true",
    },
  };
}

/** The URL query of a /wanted page with these filters (no cursor: the first page). */
export function wantedSearchParams(filters: WantedFilters, cursor?: string): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q !== null) params.set("q", filters.q);
  if (filters.category !== null) params.set("category", filters.category);
  if (filters.location !== null) params.set("location", filters.location);
  if (filters.urgent !== null) params.set("urgent", String(filters.urgent));
  if (cursor !== undefined) params.set("cursor", cursor);
  return params;
}
