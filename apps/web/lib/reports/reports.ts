// Task 7.2 (plan/task-7.2.md, DEC110): member reports. API073 (FR43, FR45, BR17, RL10, DEC43,
// DEC60, TC18, TC48), API074 and API075 (FR45, TC76).
//  - API073 is member level (an active member who acknowledged the current policies), with an
//    Idempotency-Key: 202 for a new report, 200 for the same target within 24 hours (duplicate,
//    DEC110 b) or a retry with the same key. The reporter, the member behind the target, its label
//    and the evidence come from the database, never the body.
//  - DEC110 n: the reason must fit the target type (VALIDATION_FAILED reason
//    not_allowed_for_target), checked here and again by the database.
//  - DEC110 l: can_block tells the confirmation whether to offer «احظر هذا العضو أيضاً».
//  - API074 and API075: the reporter's own reports in the reporter's words (section 6.3), never
//    the evidence or the reviewer; another member's report is NOT_FOUND (TC76).
//  - The details never go to a log, a notification, an email or the audit (BR17).
// Framework-free, so integration tests run it as is.
import {
  isReportReason,
  isReportTargetType,
  parseReportDetails,
  REPORTER_STATUSES,
  reportReasonAllowed,
  type enums,
  type ReporterOutcome,
  type ReporterStatus,
} from "@souq/domain";
import { z } from "zod";
import { requireMember, type GuardContext } from "../auth/guards.ts";
import type { AppDb } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { idempotencyKey } from "../http/idempotency.ts";

export interface ReportsContext extends GuardContext {
  db: AppDb;
}

export interface MyReportsContext extends ReportsContext {
  appSecret: string;
}

/**
 * contracts ReportInput. Unknown fields and wrong JSON types are 400; an unknown target type or
 * reason is 400 too (the enum), a reason that does not fit the type or bad details 422.
 */
export const ReportBody = z.strictObject({
  target_type: z.string(),
  target_id: z.string(),
  reason: z.string(),
  details: z.string().max(20_000).nullable().optional(),
});

/** contracts ReportReceipt. */
export interface ReportReceipt {
  id: string;
  status: ReporterStatus;
  /** DEC110 b: the same target was reported within 24 hours; this is that report. */
  duplicate: boolean;
  /** DEC110 l: the reporter may block the member behind the report now. */
  can_block: boolean;
}

export interface CreatedReport {
  receipt: ReportReceipt;
  /** false for a duplicate or a retry: the route answers 200 instead of 202. */
  created: boolean;
}

/** contracts MyReport. */
export interface MyReport {
  id: string;
  target_type: enums.ReportTargetType;
  /** DEC110 w: what the reporter saw at submission (member text); null for a former member. */
  target_label: string | null;
  reason: enums.ReportReason;
  status: ReporterStatus;
  outcome: ReporterOutcome | null;
  created_at: string;
  closed_at: string | null;
}

export interface MyReportPage {
  items: MyReport[];
  nextCursor: string | null;
}

export interface MyReportsRequest {
  status: ReporterStatus | null;
  cursor: string | null;
  limit: number;
}

interface ReportRow {
  report_id: string;
  target_type: enums.ReportTargetType;
  target_label: string | null;
  reason: enums.ReportReason;
  status: ReporterStatus;
  outcome: ReporterOutcome | null;
  created_at: Date;
  closed_at: Date | null;
}

const REPORT_COLUMNS = `report_id, target_type, target_label, reason, status, outcome, created_at,
  closed_at`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reportOf(row: ReportRow): MyReport {
  return {
    id: row.report_id,
    target_type: row.target_type,
    target_label: row.target_label,
    reason: row.reason,
    status: row.status,
    outcome: row.outcome,
    created_at: row.created_at.toISOString(),
    closed_at: row.closed_at === null ? null : row.closed_at.toISOString(),
  };
}

/** API073: the session member reports a target they see (DEC110). */
export async function createReport(request: Request, ctx: ReportsContext): Promise<CreatedReport> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const key = idempotencyKey(request);
  const input = await readJson(request, ReportBody);
  if (!isReportTargetType(input.target_type)) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "target_type", code: "invalid_value" }],
    });
  }
  if (!isReportReason(input.reason)) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "reason", code: "invalid_value" }],
    });
  }
  if (!UUID.test(input.target_id)) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "target_id", code: "invalid_value" }],
    });
  }
  const targetType = input.target_type;
  const reason = input.reason;
  if (!reportReasonAllowed(targetType, reason)) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "reason", code: "not_allowed_for_target" }],
    });
  }
  const details = parseReportDetails(input.details, reason);
  if (!details.ok) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "details", code: details.error }],
    });
  }

  // DEC72: the whole body may run again, with the same input and key; the retry finds it.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{
      report_id: string;
      status: ReporterStatus;
      created: boolean;
      duplicate: boolean;
      can_block: boolean;
    }>(
      `select report_id, status, created, duplicate, can_block
         from app.create_report($1, $2::uuid, $3, $4, $5::uuid)`,
      [targetType, input.target_id, reason, details.value, key],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.create_report returned no row");
    return {
      receipt: {
        id: row.report_id,
        status: row.status,
        duplicate: row.duplicate,
        can_block: row.can_block,
      },
      created: row.created,
    };
  });
}

/** API074's query: ?status (a reporter status), ?cursor, ?limit. */
export function myReportsRequest(params: URLSearchParams): MyReportsRequest {
  const rawStatus = params.get("status");
  let status: ReporterStatus | null = null;
  if (rawStatus !== null && rawStatus !== "") {
    const found = REPORTER_STATUSES.find((value) => value === rawStatus);
    if (found === undefined) {
      throw new ApiError("BAD_REQUEST", {
        fieldErrors: [{ field: "status", code: "invalid_value" }],
      });
    }
    status = found;
  }
  const cursor = params.get("cursor");
  return {
    status,
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

function cursorFilters(request: MyReportsRequest): Record<string, unknown> {
  return { list: "reports", status: request.status };
}

function afterOf(appSecret: string, request: MyReportsRequest): [string, string] | [null, null] {
  if (request.cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, request.cursor, cursorFilters(request));
  const [value, id] = keys;
  if (keys.length !== 2 || typeof value !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [value, id];
}

/** API074: the member's reports, newest first. */
export async function readMyReports(
  ctx: MyReportsContext,
  request: MyReportsRequest,
): Promise<MyReportPage> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const after = afterOf(ctx.appSecret, request);
  const rows = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<ReportRow & { created_key: string }>(
      `select ${REPORT_COLUMNS}, created_key from app.my_reports($1, $2, $3::uuid, $4)`,
      [request.status, after[0], after[1], request.limit + 1],
    );
    return result.rows;
  });
  const page = rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map(reportOf),
    nextCursor:
      rows.length > request.limit && last !== undefined
        ? encodeCursor(ctx.appSecret, [last.created_key, last.report_id], cursorFilters(request))
        : null,
  };
}

/** API075: one of the member's reports; another member's or an unknown id is NOT_FOUND (TC76). */
export async function readMyReport(ctx: ReportsContext, id: string): Promise<MyReport> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const row = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<ReportRow>(
      `select ${REPORT_COLUMNS} from app.my_report($1::uuid)`,
      [id],
    );
    return result.rows[0];
  });
  if (row === undefined) throw new ApiError("NOT_FOUND");
  return reportOf(row);
}
