// Task 7.3 (plan/task-7.3.md, DEC112, DEC113): the report decision rules that the decision dialog
// and the server share. The database decides again (app.decide_report, app.report_decision_allowed,
// app.restrict_account); tests/integration/admin-reports.test.ts compares the table with it.
import type { ReportDecision, ReportReason, ReportStatus, ReportTargetType } from "./enums.ts";
import { REPORT_REASONS_BY_TARGET, reportReasonAllowed } from "./reports.ts";

/** The decisions in the dialog's order. */
export const REPORT_DECISIONS: readonly ReportDecision[] = [
  "dismiss",
  "warn",
  "hide_content",
  "suspend_7d",
  "suspend_30d",
  "ban",
];

/** DEC112 c: hide_content for listings, requests and reviews only; the rest fit every type. */
export function decisionFitsTarget(type: ReportTargetType, decision: ReportDecision): boolean {
  return (
    decision !== "hide_content" || type === "listing" || type === "wanted" || type === "review"
  );
}

/** DEC112 w: the types whose decision closes every open report on the same target. */
export const BULK_CLOSE_TARGETS: readonly ReportTargetType[] = [
  "listing",
  "wanted",
  "review",
  "message",
];

/** DEC57: the length of a suspension decision, in days. */
export const SUSPEND_DAYS: Readonly<Partial<Record<ReportDecision, 7 | 30>>> = {
  suspend_7d: 7,
  suspend_30d: 30,
};

/** The decisions that act on the member's account (DEC39: a suspension and a ban cancel). */
export function isAccountDecision(decision: ReportDecision): boolean {
  return decision === "warn" || isRestriction(decision);
}

/** A suspension or a ban. */
export function isRestriction(decision: ReportDecision): boolean {
  return decision === "suspend_7d" || decision === "suspend_30d" || decision === "ban";
}

/** The account state now (DEC112 b): a suspension whose end has come is active. */
export type AccountStateNow = "active" | "suspended" | "banned";

/** DEC113: a new suspension of a suspended account must end after the current one. */
export function suspensionExtends(currentUntil: Date, days: number, now: Date): boolean {
  return now.getTime() + days * 86_400_000 > currentUntil.getTime();
}

/** Why a decision is shown but cannot be chosen (the dialog writes the reason beside it). */
export type DecisionBlock =
  /** DEC113: the account is banned: no suspension and no second ban. */
  | "banned"
  /** DEC113: the account is suspended until later than this suspension would end. */
  | "not_extending"
  /** The member's account was deleted: nothing acts on it any more. */
  | "deleted";

export interface DecisionOption {
  decision: ReportDecision;
  /** null when it may be chosen. */
  blocked: DecisionBlock | null;
}

export interface DecisionContext {
  targetType: ReportTargetType;
  /** The deciding staff member holds the owner role (ban, TC57). */
  owner: boolean;
  account: AccountStateNow;
  /** The end of the current suspension, when the account is suspended now. */
  suspendedUntil: Date | null;
  /** The member behind the report no longer has an account. */
  memberDeleted: boolean;
  now: Date;
}

/**
 * DEC112 c and d, DEC113: the decisions the dialog shows, in order. Left out: hide_content for a
 * type it does not fit, ban for a moderator. Shown but blocked, with the reason: a suspension that
 * does not extend the current one, a suspension or a ban of a banned account, an account decision
 * for a deleted member.
 */
export function decisionOptions(context: DecisionContext): DecisionOption[] {
  return REPORT_DECISIONS.filter(
    (decision) =>
      decisionFitsTarget(context.targetType, decision) && (decision !== "ban" || context.owner),
  ).map((decision) => ({ decision, blocked: decisionBlock(context, decision) }));
}

function decisionBlock(context: DecisionContext, decision: ReportDecision): DecisionBlock | null {
  if (!isAccountDecision(decision)) return null;
  if (context.memberDeleted) return "deleted";
  if (!isRestriction(decision)) return null;
  if (context.account === "banned") return "banned";
  const days = SUSPEND_DAYS[decision];
  if (
    days !== undefined &&
    context.account === "suspended" &&
    context.suspendedUntil !== null &&
    !suspensionExtends(context.suspendedUntil, days, context.now)
  ) {
    return "not_extending";
  }
  return null;
}

/** DEC112 h: the reasons the member may be told, those of the report's target type (DEC110 n). */
export function noticeReasonsFor(type: ReportTargetType): readonly ReportReason[] {
  return REPORT_REASONS_BY_TARGET[type];
}

/** DEC112 h: the dialog starts with the reporter's reason when it fits the type. */
export function defaultNoticeReason(type: ReportTargetType, reported: ReportReason): ReportReason {
  return reportReasonAllowed(type, reported) ? reported : "other";
}

/** DEC112 l: the queue's status filter; null is the open cases (received and in_review). */
export const ADMIN_REPORT_STATUSES: readonly ReportStatus[] = [
  "received",
  "in_review",
  "actioned",
  "dismissed",
];

/** API083's assignment filter. */
export const ADMIN_REPORT_ASSIGNED = ["any", "me", "unassigned"] as const;
export type AdminReportAssigned = (typeof ADMIN_REPORT_ASSIGNED)[number];

export function isOpenReportStatus(status: ReportStatus): boolean {
  return status === "received" || status === "in_review";
}

// ---------- Task 7.4 (plan/task-7.4.md, DEC114): direct actions on an account (API088) ----------
// The database decides again (app.act_on_account); tests/integration/admin-accounts.test.ts runs
// these options against it.

/** API088's actions (contracts AccountActionInput). */
export const ACCOUNT_ACTIONS = ["warning", "suspend", "unsuspend", "ban", "unban"] as const;
export type AccountAction = (typeof ACCOUNT_ACTIONS)[number];

/** The choices of the action form: a suspension has one per length (DEC57). */
export const ACCOUNT_CHOICES = [
  "unsuspend",
  "unban",
  "warning",
  "suspend_7d",
  "suspend_30d",
  "ban",
] as const;
export type AccountChoice = (typeof ACCOUNT_CHOICES)[number];

/** What a choice sends to API088. */
export const ACCOUNT_CHOICE_INPUT: Readonly<
  Record<AccountChoice, { action: AccountAction; suspend_days?: 7 | 30 }>
> = {
  unsuspend: { action: "unsuspend" },
  unban: { action: "unban" },
  warning: { action: "warning" },
  suspend_7d: { action: "suspend", suspend_days: 7 },
  suspend_30d: { action: "suspend", suspend_days: 30 },
  ban: { action: "ban" },
};

/** Lifting a suspension or a ban: no reason goes to the member (DEC114 e). */
export function isLift(choice: AccountChoice): boolean {
  return choice === "unsuspend" || choice === "unban";
}

export interface AccountChoiceContext {
  /** The staff member holds the owner role (ban and unban, DEC53). */
  owner: boolean;
  account: AccountStateNow;
  suspendedUntil: Date | null;
  now: Date;
}

export interface AccountChoiceOption {
  choice: AccountChoice;
  /** null when it may be chosen. */
  blocked: Exclude<DecisionBlock, "deleted"> | null;
}

/**
 * DEC114 n: the choices in order, the lifting of the running restriction first. Left out: a
 * lifting of what does not run, a ban and its lifting for a moderator. Shown but blocked, with the
 * reason: a suspension that does not extend the current one, a restriction of a banned account
 * (DEC113).
 */
export function accountActionOptions(context: AccountChoiceContext): AccountChoiceOption[] {
  return ACCOUNT_CHOICES.filter((choice) => {
    if (choice === "unsuspend") return context.account === "suspended";
    if (choice === "unban") return context.owner && context.account === "banned";
    return choice !== "ban" || context.owner;
  }).map((choice) => ({ choice, blocked: choiceBlock(context, choice) }));
}

function choiceBlock(
  context: AccountChoiceContext,
  choice: AccountChoice,
): AccountChoiceOption["blocked"] {
  if (choice === "warning" || isLift(choice)) return null;
  if (context.account === "banned") return "banned";
  const days = ACCOUNT_CHOICE_INPUT[choice].suspend_days;
  return days !== undefined &&
    context.account === "suspended" &&
    context.suspendedUntil !== null &&
    !suspensionExtends(context.suspendedUntil, days, context.now)
    ? "not_extending"
    : null;
}

/** DEC114 b: the shortest part of a name the panel searches for. */
export const ACCOUNT_SEARCH_MIN = 2;
/** DEC114 s: the actions a member's page shows before «عرض الكل». */
export const ACCOUNT_HISTORY_FIRST = 5;
