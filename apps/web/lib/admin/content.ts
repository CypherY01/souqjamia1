// Task 7.5 (plan/task-7.5.md, DEC115): content in the admin panel. API089 (FR54) lists the
// listings; the page's tabs read requests and reviews with the same function; the content's page
// reads one; API090, API116 and API117 (BR27, BR36, TC35, TC51, TC80) hide it or show it again; API118
// resets a member's name or removes their avatar.
//  - Guards: staff for the reads, staff_reauth for the actions (a password entry within 5
//    minutes, DEC38), then the admin session (lib/admin/session.ts).
//  - The database decides who sees what (app.content_owner_visible): a moderator never sees the
//    content of anyone else with a role, and a review only once shown (DEC108 a); anything else is
//    the same NOT_FOUND. Opening a content's page writes content.viewed in the audit (SEC09).
//  - The staff's own reason, a removed name and the content's text never go to a log, a
//    notification, an email or the audit.
// Framework-free, so integration tests run it as is.
import {
  CONTENT_ACTIONS,
  CONTENT_FILTERS,
  enums,
  isContentType,
  isProfileAction,
  isReportReason,
  parseAdminReason,
  type ContentFilter,
  type ContentType,
} from "@souq/domain";
import { z } from "zod";
import { requireStaff, type GuardContext } from "../auth/guards.ts";
import type { AppDb, Tx } from "../db/app-client.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { publicImageSet, type ImageSet } from "../media/public.ts";
import { enterAdminSession } from "./session.ts";

type Reason = enums.ReportReason;

export interface AdminContentContext extends GuardContext {
  db: AppDb;
}

export interface AdminContentListContext extends AdminContentContext {
  appSecret: string;
}

/** One row of the list (DEC115 b). */
export interface AdminContentRow {
  id: string;
  type: ContentType;
  /** A listing's or a request's title, or the start of a review's comment. */
  title: string | null;
  rating: number | null;
  price_minor: number | null;
  /** The state now (DEC87); null for a review. */
  status: string | null;
  hidden_at: string | null;
  notice_reason: Reason | null;
  owner_id: string;
  /** null for an account deleted for good. */
  owner_name: string | null;
  created_at: string;
  version: number;
}

export interface AdminContentPage {
  items: AdminContentRow[];
  nextCursor: string | null;
}

/** contracts AdminListing. */
export interface AdminListing {
  id: string;
  title: string;
  price_minor: number;
  status: enums.ListingStatus;
  hidden_at: string | null;
  notice_reason: Reason | null;
  seller: { id: string; display_name: string | null };
  created_at: string;
  version: number;
}

export interface AdminContentRequest {
  type: ContentType;
  moderation: ContentFilter;
  /** API089 only. */
  status: enums.ListingStatus | null;
  cursor: string | null;
  limit: number;
}

export interface AdminContentImage {
  media_id: string;
  /** The public copies; null while hidden or not made yet: then opened one by one (API041). */
  image: ImageSet | null;
}

/** An open case on the content that the staff member may review (DEC115 d). */
export interface ContentReport {
  id: string;
  reason: Reason;
  status: enums.ReportStatus;
  created_at: string;
}

/** A hiding or its lifting. */
export interface ContentHistoryItem {
  id: string;
  action: enums.ModerationAction;
  reversed_at: string | null;
  notice_reason: Reason | null;
  /** null when it closed the staff member's own report (TC76). */
  reason: string | null;
  actor_name: string | null;
  own_report: boolean;
  report_id: string | null;
  created_at: string;
}

export interface AdminContentDetail {
  type: ContentType;
  id: string;
  owner_id: string;
  owner_name: string | null;
  owner_deleted: boolean;
  title: string | null;
  body: string | null;
  price_minor: number | null;
  is_negotiable: boolean | null;
  condition: enums.Condition | null;
  urgent: boolean | null;
  category_label_ar: string | null;
  rating: number | null;
  subject_id: string | null;
  subject_name: string | null;
  status: string | null;
  created_at: string;
  hidden_at: string | null;
  notice_reason: Reason | null;
  version: number;
  public_page: boolean;
  images: AdminContentImage[];
  is_self: boolean;
  /** DEC115 c: a moderator with an open report on the member or their content. */
  reporter_blocked: boolean;
  /** DEC115 r: a deal waits on it (that it exists, nothing of it). */
  pending_deal: boolean;
  reports: ContentReport[];
  history: ContentHistoryItem[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

function invalid(field: string, code: string): ApiError {
  return new ApiError("BAD_REQUEST", { fieldErrors: [{ field, code }] });
}

// ---------- The list ----------

/** API089's query, or the page's with ?type (`page`): the hidden ones by default on the page. */
export function adminContentRequest(params: URLSearchParams, page: boolean): AdminContentRequest {
  const known = ["moderation", "cursor", "limit", page ? "type" : "status"];
  for (const name of params.keys()) {
    if (!known.includes(name)) throw invalid(name, "unknown");
  }
  const rawType = params.get("type") ?? "";
  const type = rawType === "" ? "listing" : rawType;
  if (!isContentType(type)) throw invalid("type", "invalid_value");
  const rawFilter = params.get("moderation") ?? "";
  const moderation = CONTENT_FILTERS.find(
    (value) => value === (rawFilter === "" ? (page ? "hidden" : "any") : rawFilter),
  );
  if (moderation === undefined) throw invalid("moderation", "invalid_value");
  const rawStatus = params.get("status") ?? "";
  const status = enums.ListingStatus.find((value) => value === rawStatus) ?? null;
  if (rawStatus !== "" && status === null) throw invalid("status", "invalid_value");
  const cursor = params.get("cursor") ?? "";
  return {
    type,
    moderation,
    status,
    cursor: cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

function cursorFilters(request: AdminContentRequest): Record<string, unknown> {
  return {
    list: "API089",
    type: request.type,
    moderation: request.moderation,
    status: request.status,
  };
}

function afterOf(appSecret: string, request: AdminContentRequest): [string, string] | [null, null] {
  if (request.cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, request.cursor, cursorFilters(request));
  const [value, id] = keys;
  if (keys.length !== 2 || typeof value !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [value, id];
}

/** One page of the list in a transaction that has entered the admin session. */
export async function adminContentRows(
  tx: Tx,
  appSecret: string,
  request: AdminContentRequest,
): Promise<AdminContentPage> {
  const after = afterOf(appSecret, request);
  const result = await tx.query<{
    content_id: string;
    title: string | null;
    rating: number | null;
    price_minor: number | null;
    status: string | null;
    hidden_at: Date | null;
    notice_reason: Reason | null;
    owner_id: string;
    owner_name: string | null;
    created_at: Date;
    version: number;
    sort_key: string;
  }>(
    `select content_id, title, rating, price_minor, status, hidden_at, notice_reason, owner_id,
            owner_name, created_at, version, sort_key
       from app.admin_contents($1, $2, $3::public.listing_status, $4, $5::uuid, $6)`,
    [request.type, request.moderation, request.status, after[0], after[1], request.limit + 1],
  );
  const page = result.rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      id: row.content_id,
      type: request.type,
      title: row.title,
      rating: row.rating,
      price_minor: row.price_minor,
      status: row.status,
      hidden_at: iso(row.hidden_at),
      notice_reason: row.notice_reason,
      owner_id: row.owner_id,
      owner_name: row.owner_name,
      created_at: row.created_at.toISOString(),
      version: row.version,
    })),
    nextCursor:
      result.rows.length > request.limit && last !== undefined
        ? encodeCursor(appSecret, [last.sort_key, last.content_id], cursorFilters(request))
        : null,
  };
}

/** API089: one page of the listings and whether moderation hides them. */
export async function readAdminListings(
  ctx: AdminContentListContext,
  request: AdminContentRequest,
): Promise<{ items: AdminListing[]; nextCursor: string | null }> {
  const { identity } = await requireStaff(ctx, { ownerOnly: false, reauth: false }, { db: ctx.db });
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  const page = await ctx.db.withActor(identity.claims, ctx.traceId, (tx) =>
    adminContentRows(tx, ctx.appSecret, request),
  );
  return {
    items: page.items.map((row) => ({
      id: row.id,
      title: row.title ?? "",
      price_minor: row.price_minor ?? 0,
      status: row.status as enums.ListingStatus,
      hidden_at: row.hidden_at,
      notice_reason: row.notice_reason,
      seller: { id: row.owner_id, display_name: row.owner_name },
      created_at: row.created_at,
      version: row.version,
    })),
    nextCursor: page.nextCursor,
  };
}

// ---------- One content ----------

interface ContentRow {
  owner_id: string;
  owner_name: string | null;
  owner_deleted: boolean;
  title: string | null;
  body: string | null;
  price_minor: number | null;
  is_negotiable: boolean | null;
  condition: enums.Condition | null;
  urgent: boolean | null;
  category_label_ar: string | null;
  rating: number | null;
  subject_id: string | null;
  subject_name: string | null;
  status: string | null;
  created_at: Date;
  hidden_at: Date | null;
  notice_reason: Reason | null;
  version: number;
  public_page: boolean;
  image_ids: string[];
  image_public_ready: boolean[];
  is_self: boolean;
  reporter_blocked: boolean;
  pending_deal: boolean;
}

/** DEC115 a to d and m, SEC09: opens a content's page (audited), then reads it; else NOT_FOUND. */
export async function openAdminContent(
  tx: Tx,
  type: string,
  id: string,
  supabaseUrl: string,
): Promise<AdminContentDetail> {
  if (!isContentType(type) || !UUID.test(id)) throw new ApiError("NOT_FOUND");
  await tx.query("select app.open_admin_content($1, $2::uuid)", [type, id]);
  const found = await tx.query<ContentRow>(
    `select owner_id, owner_name, owner_deleted, title, body, price_minor, is_negotiable, condition,
            urgent, category_label_ar, rating, subject_id, subject_name, status, created_at,
            hidden_at, notice_reason, version, public_page, image_ids::text[] as image_ids,
            image_public_ready, is_self, reporter_blocked, pending_deal
       from app.admin_content($1, $2::uuid)`,
    [type, id],
  );
  const row = found.rows[0];
  if (row === undefined) throw new ApiError("NOT_FOUND");
  const reports = await tx.query<{
    report_id: string;
    reason: Reason;
    status: enums.ReportStatus;
    created_at: Date;
  }>(`select report_id, reason, status, created_at from app.admin_content_reports($1, $2::uuid)`, [
    type,
    id,
  ]);
  const history = await tx.query<{
    action_id: string;
    action: enums.ModerationAction;
    reversed_at: Date | null;
    notice_reason: Reason | null;
    reason: string | null;
    actor_name: string | null;
    own_report: boolean;
    report_id: string | null;
    created_at: Date;
  }>(
    `select action_id, action, reversed_at, notice_reason, reason, actor_name, own_report, report_id,
            created_at
       from app.admin_content_history($1, $2::uuid)`,
    [type, id],
  );
  return {
    type,
    id,
    owner_id: row.owner_id,
    owner_name: row.owner_name,
    owner_deleted: row.owner_deleted,
    title: row.title,
    body: row.body,
    price_minor: row.price_minor,
    is_negotiable: row.is_negotiable,
    condition: row.condition,
    urgent: row.urgent,
    category_label_ar: row.category_label_ar,
    rating: row.rating,
    subject_id: row.subject_id,
    subject_name: row.subject_name,
    status: row.status,
    created_at: row.created_at.toISOString(),
    hidden_at: iso(row.hidden_at),
    notice_reason: row.notice_reason,
    version: row.version,
    public_page: row.public_page,
    images: row.image_ids.map((mediaId, index) => ({
      media_id: mediaId,
      // SEC08: a hidden listing's public copies are being removed: never link to them.
      image:
        row.hidden_at === null && row.image_public_ready[index] === true
          ? publicImageSet(supabaseUrl, mediaId)
          : null,
    })),
    is_self: row.is_self,
    reporter_blocked: row.reporter_blocked,
    pending_deal: row.pending_deal,
    reports: reports.rows.map((item) => ({
      id: item.report_id,
      reason: item.reason,
      status: item.status,
      created_at: item.created_at.toISOString(),
    })),
    history: history.rows.map((item) => ({
      id: item.action_id,
      action: item.action,
      reversed_at: iso(item.reversed_at),
      notice_reason: item.notice_reason,
      reason: item.reason,
      actor_name: item.actor_name,
      own_report: item.own_report,
      report_id: item.report_id,
      created_at: item.created_at.toISOString(),
    })),
  };
}

// ---------- API090, API116, API117, API118 ----------

/** contracts ContentModerationInput. */
export const ContentModerationBody = z.strictObject({
  action: z.string(),
  reason: z.string(),
  notice_reason: z.string().nullable().optional(),
  expected_version: z.number().int().min(1),
});

/** contracts ProfileModerationInput. */
export const ProfileModerationBody = z.strictObject({
  action: z.string(),
  reason: z.string(),
  notice_reason: z.string().nullable().optional(),
  expected_version: z.number().int().min(1),
});

/** contracts ModerationResult. */
export interface ModerationResult {
  moderation_action_id: string;
  version: number | null;
}

function reasonsOf(input: { reason: string; notice_reason?: string | null | undefined }): {
  reason: string;
  notice: Reason | null;
} {
  const reason = parseAdminReason(input.reason);
  if (!reason.ok) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "reason", code: reason.error }],
    });
  }
  const notice = input.notice_reason ?? null;
  if (notice !== null && !isReportReason(notice)) throw invalid("notice_reason", "invalid_value");
  return { reason: reason.value, notice };
}

/**
 * API090, API116 and API117: the action, its audit and its notice in one transaction. The database
 * checks everything again (app.moderate_content): who sees what, never one's own, a moderator's
 * own open report, the reasons, the version, the open cases (DEC115 d) and RL12.
 */
export async function moderateContent(
  ctx: AdminContentContext,
  type: ContentType,
  id: string,
  input: z.infer<typeof ContentModerationBody>,
): Promise<ModerationResult> {
  const { identity } = await requireStaff(ctx, { ownerOnly: false, reauth: true }, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const action = CONTENT_ACTIONS.find((value) => value === input.action);
  if (action === undefined) throw invalid("action", "invalid_value");
  const { reason, notice } = reasonsOf(input);
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  // DEC72: the whole body may run again with the same input.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ action_id: string; content_version: number }>(
      `select action_id, content_version
         from app.moderate_content($1, $2::uuid, $3, $4, $5, $6)`,
      [type, id, action, reason, notice, input.expected_version],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.moderate_content returned no row");
    return { moderation_action_id: row.action_id, version: row.content_version };
  });
}

/** API118: the name or the avatar; expected_version is the profile's (DEC115 e). */
export async function moderateProfile(
  ctx: AdminContentContext,
  id: string,
  input: z.infer<typeof ProfileModerationBody>,
): Promise<ModerationResult> {
  const { identity } = await requireStaff(ctx, { ownerOnly: false, reauth: true }, { db: ctx.db });
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  if (!isProfileAction(input.action)) throw invalid("action", "invalid_value");
  const { reason, notice } = reasonsOf(input);
  await enterAdminSession(ctx.db, identity, ctx.traceId);
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ action_id: string; profile_version: number }>(
      `select action_id, profile_version from app.moderate_profile($1::uuid, $2, $3, $4, $5)`,
      [id, input.action, reason, notice, input.expected_version],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.moderate_profile returned no row");
    return { moderation_action_id: row.action_id, version: row.profile_version };
  });
}

// ---------- «راجع في الإدارة» on the public pages (DEC115 s) ----------

/** Which of the targets the reader may act on as staff: read by the public pages only for a
 * session with a role, in place of «أبلغ». */
export async function moderatableTargets(
  tx: Tx,
  type: ContentType | "user",
  ids: readonly string[],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const result = await tx.query<{ target_id: string }>(
    "select target_id from app.moderatable_targets($1, $2::uuid[])",
    [type, [...new Set(ids)]],
  );
  return result.rows.map((row) => row.target_id);
}
