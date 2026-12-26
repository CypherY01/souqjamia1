// Task 4.6: the requester's side. API045 (FR26, UC08, RL05), API044 (FR27), API046 (FR27, DEC87,
// TC10) and API047 (FR27, DEC19, DEC87, TC38).
//  - The guard is member (session, email, account state, current terms).
//  - The bodies are the contract's WantedInput, WantedPatch and WantedTransition: any other field
//    (requester_id, status, a badge, a creation time) is 400 BAD_REQUEST and changes nothing. The
//    requester is the session's member.
//  - The text rules of @souq/domain run on what was sent, every problem at once (422 with
//    field_errors); the database checks everything again and decides: the same Idempotency-Key
//    returns the same request (200), RL05, 20 active requests (LIMIT_REACHED), NOT_FOUND for
//    another member's request, FORBIDDEN when hidden by moderation, STATE_CONFLICT for another
//    state or version, DEADLINE_PASSED for a late reopening, RATE_LIMITED past DEC87.
//  - The answer is OwnerWanted: the state now, as the database computes it (DEC87).
// Framework-free, so integration tests run it as is.
import {
  DEFAULT_MY_WANTED_TAB,
  enums,
  WANTED_ACTIONS,
  WANTED_BUDGET_MAX_MINOR,
  wantedFieldErrors,
} from "@souq/domain";
import { z } from "zod";
import { requireMember, type GuardContext } from "../auth/guards.ts";
import type { AppDb, Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { idempotencyKey } from "../http/idempotency.ts";
import { hiddenReasons } from "../listings/hidden.ts";
import { REF_COLUMNS } from "../listings/public.ts";
import { wantedRefsOf, type WantedCard, type WantedRefColumns } from "./public.ts";

const Budget = z.int().min(0).max(WANTED_BUDGET_MAX_MINOR).nullable();

export const WantedBody = z.strictObject({
  title: z.string(),
  description: z.string(),
  category_id: z.uuid(),
  budget_minor: Budget,
  urgent: z.boolean(),
});
export type WantedBody = z.infer<typeof WantedBody>;

export const WantedPatchBody = z.strictObject({
  title: z.string().optional(),
  description: z.string().optional(),
  category_id: z.uuid().optional(),
  budget_minor: Budget.optional(),
  urgent: z.boolean().optional(),
  expected_version: z.int().min(1),
});
export type WantedPatchBody = z.infer<typeof WantedPatchBody>;

export const WantedTransitionBody = z.strictObject({
  action: z.enum(WANTED_ACTIONS),
  expected_version: z.int().min(1),
});

/** The contract's OwnerWanted. */
export interface OwnerWanted extends WantedCard {
  closed_reason: enums.WantedClosedReason | null;
  first_closed_at: string | null;
  closed_at: string | null;
  reopen_count: number;
  expires_at: string;
  reopen_available_until: string | null;
  moderation_hidden: boolean;
  /** DEC115 w: the reason its owner was told, while hidden. */
  moderation_reason: enums.ReportReason | null;
  version: number;
  updated_at: string;
}

export interface OwnerWantedPage {
  items: OwnerWanted[];
  nextCursor: string | null;
}

interface OwnerRow extends WantedRefColumns {
  wanted_id: string;
  title: string;
  description: string;
  budget_minor: number | null;
  urgent: boolean;
  status: enums.WantedStatus;
  closed_reason: enums.WantedClosedReason | null;
  first_closed_at: Date | null;
  closed_at: Date | null;
  reopen_count: number;
  expires_at: Date;
  reopen_available_until: Date | null;
  moderation_hidden: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
  sort_key: string;
}

const OWNER_COLUMNS = `wanted_id, title, description, ${REF_COLUMNS}, budget_minor, urgent,
  status::text as status, closed_reason::text as closed_reason, first_closed_at, closed_at,
  reopen_count, expires_at, reopen_available_until, moderation_hidden, version, created_at,
  updated_at, sort_key`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toOwnerWanted(
  row: OwnerRow,
  reasons: ReadonlyMap<string, enums.ReportReason>,
): OwnerWanted {
  return {
    id: row.wanted_id,
    title: row.title,
    description: row.description,
    ...wantedRefsOf(row),
    budget_minor: row.budget_minor,
    urgent: row.urgent,
    status: row.status,
    requester_student_badge: false,
    created_at: row.created_at.toISOString(),
    closed_reason: row.closed_reason,
    first_closed_at: row.first_closed_at?.toISOString() ?? null,
    closed_at: row.closed_at?.toISOString() ?? null,
    reopen_count: row.reopen_count,
    expires_at: row.expires_at.toISOString(),
    reopen_available_until: row.reopen_available_until?.toISOString() ?? null,
    moderation_hidden: row.moderation_hidden,
    moderation_reason: reasons.get(row.wanted_id) ?? null,
    version: row.version,
    updated_at: row.updated_at.toISOString(),
  };
}

/** The session member's own request, or null (another member's, or an unknown id). */
export async function readOwnerWanted(tx: Tx, id: string): Promise<OwnerWanted | null> {
  if (!UUID.test(id)) return null;
  const result = await tx.query<OwnerRow>(`select ${OWNER_COLUMNS} from app.owner_wanted($1)`, [
    id,
  ]);
  const row = result.rows[0];
  if (row === undefined) return null;
  return toOwnerWanted(row, await hiddenReasons(tx, "wanted", row.moderation_hidden ? [id] : []));
}

async function answer(tx: Tx, id: string): Promise<OwnerWanted> {
  const wanted = await readOwnerWanted(tx, id);
  if (wanted === null) throw new Error("the managed wanted request is not readable by its owner");
  return wanted;
}

export interface WantedContext extends GuardContext {
  db: AppDb;
}

export interface MyWantedContext extends WantedContext {
  appSecret: string;
}

export interface CreatedWanted {
  wanted: OwnerWanted;
  /** false for a logical retry (the same key): the route answers 200 instead of 201. */
  created: boolean;
}

/** API045: publishes a wanted request (201), or returns the same one for the same key (200). */
export async function createWanted(request: Request, ctx: WantedContext): Promise<CreatedWanted> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const key = idempotencyKey(request);
  const input = await readJson(request, WantedBody);
  const fieldErrors = wantedFieldErrors(input);
  if (fieldErrors.length > 0) {
    throw new ApiError("VALIDATION_FAILED", { fieldErrors: [...fieldErrors] });
  }
  const payload = input;

  // DEC72: the whole body may run again; it does everything through tx, with the same inputs.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ wanted_id: string; created: boolean }>(
      "select wanted_id, created from app.create_wanted($1, $2::jsonb)",
      [key, JSON.stringify(payload)],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.create_wanted returned no row");
    return { wanted: await answer(tx, row.wanted_id), created: row.created };
  });
}

/** API046: the request after the edit (OwnerWantedOk). */
export async function updateWanted(
  request: Request,
  id: string,
  ctx: WantedContext,
): Promise<OwnerWanted> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const input = await readJson(request, WantedPatchBody);
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  const fieldErrors = wantedFieldErrors(input);
  if (fieldErrors.length > 0) {
    throw new ApiError("VALIDATION_FAILED", { fieldErrors: [...fieldErrors] });
  }
  const { expected_version, ...patch } = input;
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.update_wanted($1, $2, $3::jsonb)", [
      id,
      expected_version,
      JSON.stringify(patch),
    ]);
    return answer(tx, id);
  });
}

/** API047: the request after found, close or reopen (OwnerWantedOk). */
export async function transitionWanted(
  request: Request,
  id: string,
  ctx: WantedContext,
): Promise<OwnerWanted> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const input = await readJson(request, WantedTransitionBody);
  if (!UUID.test(id)) throw new ApiError("NOT_FOUND");
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.transition_wanted($1, $2, $3)", [
      id,
      input.action,
      input.expected_version,
    ]);
    return answer(tx, id);
  });
}

export interface MyWantedRequest {
  status: enums.WantedStatus;
  cursor: string | null;
  limit: number;
}

/** API044's query: status (the active tab by default), cursor and limit; BAD_REQUEST otherwise. */
export function myWantedRequest(params: URLSearchParams): MyWantedRequest {
  const status = params.get("status");
  if (
    status !== null &&
    status !== "" &&
    !(enums.WantedStatus as readonly string[]).includes(status)
  ) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "status", code: "invalid_value" }],
    });
  }
  const cursor = params.get("cursor");
  return {
    status:
      status === null || status === "" ? DEFAULT_MY_WANTED_TAB : (status as enums.WantedStatus),
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

/** API044: one page of the member's tab, newest first by the tab's time. */
export async function readMyWanted(
  ctx: MyWantedContext,
  request: MyWantedRequest,
): Promise<OwnerWantedPage> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const bound = { list: "my-wanted", status: request.status };
  let after: [string, string] | [null, null] = [null, null];
  if (request.cursor !== null) {
    const keys = decodeCursor(ctx.appSecret, request.cursor, bound);
    const [key, id] = keys;
    if (keys.length !== 2 || typeof key !== "string" || typeof id !== "string" || !UUID.test(id)) {
      throw new ApiError("INVALID_CURSOR");
    }
    after = [key, id];
  }
  const { rows, reasons } = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<OwnerRow>(
      `select ${OWNER_COLUMNS}
         from app.my_wanted($1::public.wanted_status, $2, $3::uuid, $4)`,
      [request.status, after[0], after[1], request.limit + 1],
    );
    const hidden = result.rows.filter((row) => row.moderation_hidden).map((row) => row.wanted_id);
    return { rows: result.rows, reasons: await hiddenReasons(tx, "wanted", hidden) };
  });
  const page = rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map((row) => toOwnerWanted(row, reasons)),
    nextCursor:
      rows.length > request.limit && last !== undefined
        ? encodeCursor(ctx.appSecret, [last.sort_key, last.wanted_id], bound)
        : null,
  };
}

/** The member's own request for the edit page, or null (another member's or unknown). */
export async function readWantedForOwner(
  ctx: WantedContext,
  id: string,
): Promise<OwnerWanted | null> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  return ctx.db.withActor(identity.claims, ctx.traceId, (tx) => readOwnerWanted(tx, id));
}
