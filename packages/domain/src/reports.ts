// Task 7.2 (plan/task-7.2.md, DEC110): the report rules that the browser and the server share.
// The database decides (app.create_report, app.report_reason_allowed, CHECKs report_*); these
// parse the input the same way and say which reasons the dialog shows (DEC110 n).
// tests/integration/reports.test.ts compares REPORT_REASONS_BY_TARGET with the database.
import { ReportReason, ReportTargetType } from "./enums.ts";
import { parseDescriptionText, type ListingTextError } from "./listing.ts";
import { countChars } from "./text.ts";

/** UC15: optional details up to 2000 code points; «سبب آخر» needs 10 at least. */
export const REPORT_DETAILS_MAX = 2000;
export const REPORT_OTHER_DETAILS_MIN = 10;
/** RL10, DEC110 c: new reports per member in a moving 24 hours. */
export const REPORTS_PER_DAY = 10;
/** DEC110 b: the same target again within 24 hours returns the first report. */
export const REPORT_DUPLICATE_HOURS = 24;

/**
 * DEC110 n: the reasons of each target type, in the dialog's order. «سعر مضلل» for listings and
 * requests only; «سلعة ممنوعة» not for reviews or members; «مكرر أو مزعج» not for reviews (one
 * review per party of a deal never repeats; a promotional comment is «محتوى غير لائق» or «سبب آخر»).
 */
export const REPORT_REASONS_BY_TARGET: Readonly<Record<ReportTargetType, readonly ReportReason[]>> =
  {
    listing: [
      "inappropriate_content",
      "fraud",
      "illegal_goods",
      "harassment",
      "spam",
      "misleading_price",
      "other",
    ],
    wanted: [
      "inappropriate_content",
      "fraud",
      "illegal_goods",
      "harassment",
      "spam",
      "misleading_price",
      "other",
    ],
    conversation: [
      "inappropriate_content",
      "fraud",
      "illegal_goods",
      "harassment",
      "spam",
      "other",
    ],
    message: ["inappropriate_content", "fraud", "illegal_goods", "harassment", "spam", "other"],
    review: ["inappropriate_content", "fraud", "harassment", "other"],
    user: ["inappropriate_content", "fraud", "harassment", "spam", "other"],
  };

/** DEC110 n: whether a reason fits a target type (the server's check; the dialog shows only these). */
export function reportReasonAllowed(type: ReportTargetType, reason: ReportReason): boolean {
  return REPORT_REASONS_BY_TARGET[type].includes(reason);
}

export function isReportTargetType(value: unknown): value is ReportTargetType {
  return typeof value === "string" && (ReportTargetType as readonly string[]).includes(value);
}

export function isReportReason(value: unknown): value is ReportReason {
  return typeof value === "string" && (ReportReason as readonly string[]).includes(value);
}

/** DEC110 l: the report types after which the confirmation may offer a block. */
export const REPORT_BLOCK_OFFER_TYPES: readonly ReportTargetType[] = [
  "conversation",
  "message",
  "user",
];

export type ReportDetailsError = ListingTextError | "required";

export type ReportDetailsResult =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: ReportDetailsError };

/**
 * UC15: the details as stored: line breaks kept, NFC, trimmed; empty is none (null). More than
 * 2000 code points is too_big; with «سبب آخر» none is required and fewer than 10 too_small.
 */
export function parseReportDetails(
  input: string | null | undefined,
  reason: ReportReason,
): ReportDetailsResult {
  const raw = input ?? "";
  const text = parseDescriptionText(raw, 1, REPORT_DETAILS_MAX);
  if (!text.ok && text.error !== "required") return { ok: false, error: text.error };
  const value = text.ok ? text.value : null;
  if (reason === "other") {
    if (value === null) return { ok: false, error: "required" };
    if (countChars(value) < REPORT_OTHER_DETAILS_MIN) return { ok: false, error: "too_small" };
  }
  return { ok: true, value };
}

/** Section 6.3: the status as the reporter sees it. */
export type ReporterStatus = "received" | "in_review" | "closed";
export const REPORTER_STATUSES: readonly ReporterStatus[] = ["received", "in_review", "closed"];
export type ReporterOutcome = "action_taken" | "no_violation";

/** The badge of a report card: the status, or the outcome of a closed report. */
export function reportBadge(
  status: ReporterStatus,
  outcome: ReporterOutcome | null,
): ReporterStatus | ReporterOutcome {
  return status === "closed" && outcome !== null ? outcome : status;
}
