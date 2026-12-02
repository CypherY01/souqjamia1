// Task 5.6 (plan/task-5.6.md, DEC94): meetup proposals. FR37 to FR39 (no attendance, DEC47),
// BR10, BR14, BR34, DEC28, DEC44, TC16, TC46, TC47. Shared by the dialog and the server; the
// database checks the same again.
import type { MeetupStatus } from "./enums.ts";
import { countChars, normalizeText } from "./text.ts";

/** DEC28, DEC94 a: the short text of «مكان آخر». */
export const MEETUP_PLACE_MAX = 120;
/** The optional note (contracts MeetupNote). */
export const MEETUP_NOTE_MAX = 500;
/** BR14: 30 minutes to 30 days ahead, by the server's clock. */
export const MEETUP_MIN_AHEAD_MS = 30 * 60_000;
export const MEETUP_MAX_AHEAD_MS = 30 * 24 * 3_600_000;
/** DEC94 e: future non-cancelled meetups per conversation (RL08). */
export const MEETUP_FUTURE_MAX = 4;
/** DEC94 c: an accepted meeting may be cancelled until 24 hours after its time. */
export const MEETUP_CANCEL_AFTER_MS = 24 * 3_600_000;
/** TC47: a cancellation from one hour before the time on is late. */
export const MEETUP_LATE_MS = 3_600_000;
/** Asia/Riyadh has no daylight saving time: always UTC+03:00. */
export const RIYADH_OFFSET = "+03:00";
export const MEETUP_TIMEZONE = "Asia/Riyadh";

// Control and bidi control characters, built from code points (no control character in the
// source, tests/unit/source-hygiene.test.ts).
const range = (from: number, to: number) =>
  `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`;
const PLACE_FORBIDDEN = new RegExp(
  `[${range(0x01, 0x1f)}${range(0x7f, 0x9f)}${range(0x202a, 0x202e)}${range(0x2066, 0x2069)}]`,
  "u",
);
const NOTE_FORBIDDEN = new RegExp(
  `[${range(0x01, 0x08)}${range(0x0b, 0x1f)}${range(0x7f, 0x9f)}${range(0x202a, 0x202e)}${range(0x2066, 0x2069)}]`,
  "u",
);

export type TextResult =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: "required" | "too_big" | "invalid_format" };

/** The place text, stored as typed after NFC and trim (DEC50): 1 to 120, one line. */
export function parsePlaceText(input: string): TextResult {
  const value = normalizeText(input);
  if (value === "") return { ok: false, error: "required" };
  if (countChars(value) > MEETUP_PLACE_MAX) return { ok: false, error: "too_big" };
  if (value.includes("\n") || PLACE_FORBIDDEN.test(value)) {
    return { ok: false, error: "invalid_format" };
  }
  return { ok: true, value };
}

/** The optional note: empty is none; at most 500 after NFC and trim. */
export function parseMeetupNote(input: string | undefined): TextResult {
  const value = normalizeText((input ?? "").replaceAll("\r", ""));
  if (value === "") return { ok: true, value: null };
  if (countChars(value) > MEETUP_NOTE_MAX) return { ok: false, error: "too_big" };
  if (NOTE_FORBIDDEN.test(value)) return { ok: false, error: "invalid_format" };
  return { ok: true, value };
}

/**
 * The UTC instant of a date (YYYY-MM-DD) and time (HH:MM) typed in Riyadh time (TC16, TC46), or
 * null for a malformed or impossible date.
 */
export function riyadhToUtc(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const at = new Date(`${date}T${time}:00${RIYADH_OFFSET}`);
  if (Number.isNaN(at.getTime())) return null;
  // Reject a rolled-over date (2026-02-30 is not 2026-03-02).
  const back = new Date(at.getTime() + 3 * 3_600_000).toISOString();
  return back.slice(0, 10) === date && back.slice(11, 16) === time ? at : null;
}

/** BR14: the time's field code by the server's clock, or null when it is allowed. */
export function meetupTimeError(at: Date, now: Date): "too_soon" | "too_late" | null {
  const ahead = at.getTime() - now.getTime();
  if (ahead < MEETUP_MIN_AHEAD_MS) return "too_soon";
  if (ahead > MEETUP_MAX_AHEAD_MS) return "too_late";
  return null;
}

/** DEC94 b: an unanswered proposal past its time is expired, in every read. */
export function meetupStatusAt(status: MeetupStatus, at: Date, now: Date): MeetupStatus {
  return status === "proposed" && at.getTime() <= now.getTime() ? "expired" : status;
}

/** DEC94 c: whether a meetup may still be cancelled now. */
export function meetupCancellable(status: MeetupStatus, at: Date, now: Date): boolean {
  if (status === "proposed") return at.getTime() > now.getTime();
  if (status === "accepted") return now.getTime() <= at.getTime() + MEETUP_CANCEL_AFTER_MS;
  return false;
}

/** TC47: a cancellation now would be late (from one hour before the time on). */
export function isLateCancel(at: Date, now: Date): boolean {
  return now.getTime() >= at.getTime() - MEETUP_LATE_MS;
}

export type MeetupAction = "accept" | "reject" | "cancel";

/** FR39, BR34: the recipient accepts or rejects a proposal before its time; either party cancels. */
export function allowedMeetupActions(
  status: MeetupStatus,
  readerIsRecipient: boolean,
  at: Date,
  now: Date,
): readonly MeetupAction[] {
  const actions: MeetupAction[] = [];
  const current = meetupStatusAt(status, at, now);
  if (current === "proposed" && readerIsRecipient) actions.push("accept", "reject");
  if (meetupCancellable(current, at, now)) actions.push("cancel");
  return actions;
}
