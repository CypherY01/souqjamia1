// Task 7.3 (plan/task-7.3.md, DEC112, DEC113): the report queue and the decisions. API083 (FR54,
// FR67), API084 (SEC09, TC57, TC76), API085 (DEC112 e) and API086 (BR11, BR17, BR36, DEC39,
// TC18, TC48, TC57).
//  - Guards: staff for API083 to API085 (DEC112 e: the owner assigns, a moderator takes a case
//    for themselves), staff_reauth for API086 (a password entry within 5 minutes, DEC112 d), then
//    the admin session (lib/admin/session.ts).
//  - The database decides who may review a case (app.report_reviewer_allowed: never the reporter
//    or the member behind it, a case about a staff member for the owner role only); anything else
//    is the same NOT_FOUND. Opening a case writes report.case_viewed in the audit (SEC09).
//  - The reviewer's reason, the report's details and the evidence never go to a log, a
//    notification, an email or the audit (BR17).
// Framework-free, so integration tests run it as is.
import {
  ADMIN_REPORT_ASSIGNED,
  ADMIN_REPORT_STATUSES,
  enums,
  isReportReason,
  parseAdminReason,
  type AccountStateNow,
  type AdminReportAssigned,
} from "@souq/domain";
import { z } from "zod";
import { requireStaff, type GuardContext } from "../auth/guards.ts";
import type { AppDb, Tx } from "../db/app-client.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { enterAdminSession } from "./session.ts";

type TargetType = enums.ReportTargetType;
type Reason = enums.ReportReason;
type Status = enums.ReportStatus;
type Decision = enums.ReportDecision;

export interface AdminReportsContext extends GuardContext {
  db: AppDb;
}

export interface AdminQueueContext extends AdminReportsContext {
  appSecret: string;
}

/** contracts AdminReportSummary. */
export interface AdminReportSummary {
  id: string;
  target_type: TargetType;
  target_id: string;
  target_user_id: string | null;
  /** DEC110 w: what the reporter saw (member text, shown as plain text). */
  target_label: string | null;
  reason: Reason;
  status: Status;
  assigned_to: string | null;
  assigned_name: string | null;
  created_at: string;
  closed_at: string | null;
  version: number;
  /** The open reports on the same target, this one included (a number only). */
  open_on_target: number;
}

/** contracts EvidenceItem: the snapshot captured with the report (DEC43, DEC60, DEC110 e). */
export interface EvidenceItem {
  id: string;
  captured_at: string;
  content: Record<string, unknown>;
  message_seq: number | null;
  is_reported: boolean;
  media_ids: string[];
}

/** DEC112 w (owner edit 1): another report on the same target. */
export interface RelatedReport {
  id: string;
  reason: Reason;
  status: Status;
  created_at: string;
}

/** DEC112 e: a reviewer the owner may assign. */
export interface AdminReviewer {
  user_id: string;
  display_name: string;
  role: enums.Role;
}

/** DEC112: «الحالة الآن» of the target; null for a conversation or a message. */
export type TargetNow = "visible" | "hidden" | "unavailable" | null;

/** contracts AdminReportDetail. */
export interface AdminReportDetail extends AdminReportSummary {
  reporter_id: string;
  /** DEC112 k: for the reviewer only; null for a deleted account. */
  reporter_name: string | null;
  details: string | null;
  target_user_name: string | null;
  target_user_staff: boolean;
  target_user_owner: boolean;
  target_now: TargetNow;
  decision: Decision | null;
  decision_reason: string | null;
  notice_reason: Reason | null;
  decided_by: string | null;
  decided_by_name: string | null;
  /** DEC112 w, DEC113: the member's account now. */
  account: {
    state: AccountStateNow;
    suspended_until: string | null;
    deletion_requested: boolean;
    /** Task 7.5 (DEC115 l): whether there is an avatar to remove, a name of the site already. */
    has_avatar: boolean;
    name_system: boolean;
  };
  /** DEC115 r: a deal waits on the reported listing or request (nothing of it). */
  pending_deal: boolean;
  evidence: EvidenceItem[];
  related: RelatedReport[];
}

export interface AdminReportPage {
  items: AdminReportSummary[];
  nextCursor: string | null;
}

export interface AdminReportCounts {
  open: number;
  /** DEC112 d (owner edit 2): the owner role only; null for a moderator. */
  needsReviewer: number | null;
}

export interface AdminReportsRequest {
  /** null: the open cases (received and in_review). */
  status: Status | null;
  assigned: AdminReportAssigned;
  cursor: string | null;
  limit: number;
}

interface SummaryRow {
  report_id: string;
  target_type: TargetType;
  target_id: string;
  target_user_id: string | null;
  target_label: string | null;
  reason: Reason;
  status: Status;
  assigned_to: string | null;
  assigned_name: string | null;
  created_at: Date;
  closed_at: Date | null;
  version: number;
  open_on_target: number;
  sort_key: string;
}

interface DetailRow {
  report_id: string;
  target_type: TargetType;
  target_id: string;
  target_user_id: string | null;
  target_user_name: string | null;
  target_user_staff: boolean;
  target_user_owner: boolean;
  target_label: string | null;
  target_now: TargetNow;
  reason: Reason;
  details: string | null;
  status: Status;
  assigned_to: string | null;
  assigned_name: string | null;
  reporter_id: string;
  reporter_name: string | null;
  created_at: Date;
  closed_at: Date | null;
  version: number;
  decision: Decision | null;
  decision_reason: string | null;
  notice_reason: Reason | null;
  decided_by: string | null;
  decided_by_name: string | null;
  account_state: AccountStateNow;
  suspended_until: Date | null;
  deletion_requested: boolean;
  pending_deal: boolean;
  has_avatar: boolean;
  name_system: boolean;
}

const SUMMARY_COLUMNS = `report_id, target_type, target_id, target_user_id, target_label, reason,
  status, assigned_to, assigned_name, created_at, closed_at, version, open_on_target, sort_key`;

const DETAIL_COLUMNS = `report_id, target_type, target_id, target_user_id, target_user_name,
  target_user_staff, target_user_owner, target_label, target_now, reason, details, status,
  assigned_to, assigned_name, reporter_id, reporter_name, created_at, closed_at, version, decision,
  decision_reason, notice_reason, decided_by, decided_by_name, account_state, suspended_until,
  deletion_requested, pending_deal, has_avatar, name_system`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

function summaryOf(row: SummaryRow): AdminReportSummary {
  return {
    id: row.report_id,
    target_type: row.target_type,
    target_id: row.target_id,
    target_user_id: row.target_user_id,
    target_label: row.target_label,
    reason: row.reason,
    status: row.status,
    assigned_to: row.assigned_to,
    assigned_name: row.assigned_name,
    created_at: row.created_at.toISOString(),
    closed_at: iso(row.closed_at),
    version: row.version,
    open_on_target: row.open_on_target,
  };
}

// ---------- API083 ----------

/** API083's query: ?status (one ReportStatus; none is the open cases), ?assigned, ?cursor, ?limit. */
export function adminReportsRequest(params: URLSearchParams): AdminReportsRequest {
  for (const name of params.keys()) {
    if (!["status", "assigned", "cursor", "limit"].includes(name)) {
      throw new ApiError("BAD_REQUEST", { fieldErrors: [{ field: name, code: "unknown" }] });
    }
  }
  const rawStatus = params.get("status");
  let status: Status | null = null;
  if (rawStatus !== null && rawStatus !== "") {
    const found = ADMIN_REPORT_STATUSES.find((value) => value === rawStatus);
    if (found === undefined) {
      throw new ApiError("BAD_REQUEST", {
        fieldErrors: [{ field: "status", code: "invalid_value" }],
      });
    }
    status = found;
  }
  const rawAssigned = params.get("assigned");
  let assigned: AdminReportAssigned = "any";
  if (rawAssigned !== null && rawAssigned !== "") {
    const found = ADMIN_REPORT_ASSIGNED.find((value) => value === rawAssigned);
    if (found === undefined) {
      throw new ApiError("BAD_REQUEST", {
        fieldErrors: [{ field: "assigned", code: "invalid_value" }],
      });
    }
    assigned = found;
  }
  const cursor = params.get("cursor");
  return {
    status,
    assigned,
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

function cursorFilters(request: AdminReportsRequest): Record<string, unknown> {
  return { list: "API083", status: request.status, assigned: request.assigned };
}

function afterOf(appSecret: string, request: AdminReportsRequest): [string, string] | [null, null] {
  if (request.cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, request.cursor, cursorFilters(request));
  const [value, id] = keys;
  if (keys.length !== 2 || typeof value !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [value, id];
}

/** API083's rows in a transaction that has entered the admin session. */
export async function adminReportRows(
  tx: Tx,
  appSecret: string,
  request: AdminReportsRequest,
): Promise<AdminReportPage> {
  const after = afterOf(appSecret, request);
  const result = await tx.query<SummaryRow>(
    `select ${SUMMARY_COLUMNS} from app.admin_reports($1, $2, $3, $4::uuid, $5)`,
    [request.status, request.assigned, after[0], after[1], request.limit + 1],
  );
  const rows = result.rows;
  const page = rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map(summaryOf),
    nextCursor:
      rows.length > request.limit && last !== undefined
        ? encodeCursor(appSecret, [last.sort_key, last.report_id], cursorFilters(request))
        : null,
  };
}

/** The panel's numbers (the menu, the home page, the queue's head). */
export async function adminReportCounts(tx: Tx): Promise<AdminReportCounts> {
  const result = await tx.query<{ open_count: number; needs_reviewer: number | null }>(
    "select open_count, needs_reviewer from app.admin_report_counts()",
  );
  const row = result.rows[0];
  return { open: row?.open_count ?? 0, needsReviewer: row?.needs_reviewer ?? null };
}

/** API083: one page of the queue. */
export async function readAdminReports(
  ctx: AdminQueueContext,
  request: AdminReportsRequest,
): Promise<AdminReportPage> {
  const { identity } = await requireStaff(ctx, { ownerOnly: false, reauth: false }, { db: ctx.db });
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  return ctx.db.withActor(identity.claims, ctx.traceId, (tx) =>
    adminReportRows(tx, ctx.appSecret, request),
  );
}

// ---------- API084 ----------

/** One case, its evidence and the other reports on its target, without auditing (internal). */
export async function adminReportDetail(tx: Tx, id: string): Promise<AdminReportDetail | null> {
  const found = await tx.query<DetailRow>(
    `select ${DETAIL_COLUMNS} from app.admin_report($1::uuid)`,
    [id],
  );
  const row = found.rows[0];
  if (row === undefined) return null;
  const evidence = await tx.query<{
    evidence_id: string;
    captured_at: Date;
    content: Record<string, unknown>;
    message_seq: string | null;
    is_reported: boolean;
    media_ids: string[];
  }>(
    `select evidence_id, captured_at, content, message_seq, is_reported, media_ids
       from app.admin_report_evidence($1::uuid)`,
    [id],
  );
  const related = await tx.query<{
    report_id: string;
    reason: Reason;
    status: Status;
    created_at: Date;
  }>("select report_id, reason, status, created_at from app.admin_report_related($1::uuid)", [id]);
  return {
    id: row.report_id,
    target_type: row.target_type,
    target_id: row.target_id,
    target_user_id: row.target_user_id,
    target_label: row.target_label,
    reason: row.reason,
    status: row.status,
    assigned_to: row.assigned_to,
    assigned_name: row.assigned_name,
    created_at: row.created_at.toISOString(),
    closed_at: iso(row.closed_at),
    version: row.version,
    open_on_target:
      (row.closed_at === null ? 1 : 0) +
      related.rows.filter((item) => item.status === "received" || item.status === "in_review")
        .length,
    reporter_id: row.reporter_id,
    reporter_name: row.reporter_name,
    details: row.details,
    target_user_name: row.target_user_name,
    target_user_staff: row.target_user_staff,
    target_user_owner: row.target_user_owner,
    target_now: row.target_now,
    decision: row.decision,
    decision_reason: row.decision_reason,
    notice_reason: row.notice_reason,
    decided_by: row.decided_by,
    decided_by_name: row.decided_by_name,
    account: {
      state: row.account_state,
      suspended_until: iso(row.suspended_until),
      deletion_requested: row.deletion_requested,
      has_avatar: row.has_avatar,
      name_system: row.name_system,
    },
    pending_deal: row.pending_deal,
    evidence: evidence.rows.map((item) => ({
      id: item.evidence_id,
      captured_at: item.captured_at.toISOString(),
      content: item.content,
      message_seq: item.message_seq === null ? null : Number(item.message_seq),
      is_reported: item.is_reported,
      media_ids: item.media_ids,
    })),
    related: related.rows.map((item) => ({
      id: item.report_id,
      reason: item.reason,
      status: item.status,
      created_at: item.created_at.toISOString(),
    })),
  };
}

/** SEC09: opens a case (audited each time), then reads it; NOT_FOUND when it may not be reviewed. */
export async function openAdminReport(tx: Tx, id: string): Promise<AdminReportDetail> {
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  await tx.query("select app.open_report_case($1::uuid)", [id]);
  const detail = await adminReportDetail(tx, id);
  if (detail === null) throw new ApiError("NOT_FOUND");
  return detail;
}

/** DEC112 e: the reviewers the owner may assign the case to. */
export async function adminReportReviewers(tx: Tx, id: string): Promise<AdminReviewer[]> {
  const result = await tx.query<AdminReviewer>(
    "select user_id, display_name, role from app.admin_report_reviewers($1::uuid)",
    [id],
  );
  return result.rows;
}

/** API084: one case with its limited evidence; the opening is audited (SEC09). */
export async function readAdminReport(
  ctx: AdminReportsContext,
  id: string,
): Promise<AdminReportDetail> {
  const { identity } = await requireStaff(ctx, { ownerOnly: false, reauth: false }, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  return ctx.db.withActor(identity.claims, ctx.traceId, (tx) => openAdminReport(tx, id));
}

// ---------- API085 ----------

/** contracts AssignInput. */
export const AssignBody = z.strictObject({
  reviewer_id: z.string(),
  expected_version: z.number().int().min(1),
});

/** API085: the owner assigns an allowed reviewer; a moderator takes the case themselves. */
export async function assignReport(
  ctx: AdminReportsContext,
  id: string,
  input: z.infer<typeof AssignBody>,
): Promise<AdminReportDetail> {
  const { identity } = await requireStaff(ctx, { ownerOnly: false, reauth: false }, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  if (!UUID.test(input.reviewer_id)) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "reviewer_id", code: "not_eligible" }],
    });
  }
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  // DEC72: the whole body may run again with the same input.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.assign_report($1::uuid, $2::uuid, $3)", [
      id,
      input.reviewer_id,
      input.expected_version,
    ]);
    const detail = await adminReportDetail(tx, id);
    if (detail === null) throw new ApiError("NOT_FOUND");
    return detail;
  });
}

// ---------- API086 ----------

/** contracts ReportDecisionInput (with notice_reason, DEC112 h). */
export const DecisionBody = z.strictObject({
  decision: z.string(),
  reason: z.string(),
  notice_reason: z.string().nullable().optional(),
  expected_version: z.number().int().min(1),
});

function decisionOf(value: string): Decision {
  const found = enums.ReportDecision.find((item) => item === value);
  if (found === undefined) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "decision", code: "invalid_value" }],
    });
  }
  return found;
}

/**
 * API086: the decision, its action, the audit and the notices in one transaction. The database
 * checks everything again: the case the caller may review, ban for the owner role (TC57), the
 * decision for the type (DEC112 c), the notice reason (DEC112 h), DEC113, the version (409), RL12.
 */
export async function decideReport(
  ctx: AdminReportsContext,
  id: string,
  input: z.infer<typeof DecisionBody>,
): Promise<AdminReportDetail> {
  const { identity, state } = await requireStaff(
    ctx,
    { ownerOnly: false, reauth: true },
    { db: ctx.db },
  );
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const decision = decisionOf(input.decision);
  if (decision === "ban" && !state.roles.includes("owner")) throw new ApiError("FORBIDDEN");
  const reason = parseAdminReason(input.reason);
  if (!reason.ok) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "reason", code: reason.error }],
    });
  }
  const notice = input.notice_reason ?? null;
  if (notice !== null && !isReportReason(notice)) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "notice_reason", code: "invalid_value" }],
    });
  }
  if (decision === "dismiss" && notice !== null) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "notice_reason", code: "not_allowed" }],
    });
  }
  if (decision !== "dismiss" && notice === null) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "notice_reason", code: "required" }],
    });
  }
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.decide_report($1::uuid, $2, $3, $4, $5)", [
      id,
      decision,
      reason.value,
      notice,
      input.expected_version,
    ]);
    const detail = await adminReportDetail(tx, id);
    if (detail === null) throw new ApiError("NOT_FOUND");
    return detail;
  });
}
