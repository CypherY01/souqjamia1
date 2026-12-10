// Task 5.7 (plan/task-5.7.md, DEC95): blocks between members. API062 (FR44, FR79, BR30, DEC12,
// DEC39, TC17, TC45, TC49), API063 (FR63, BR16, TC49) and API064 (FR63).
//  - The guard is member, as x-access says; the database checks again (assert_active_member).
//  - app.block_member() decides: NOT_FOUND for a member the caller has no conversation with (an
//    unknown id too, DEC95 a), SELF_ACTION for the caller, RATE_LIMITED past 30 real changes an
//    hour (DEC95 d). It cancels the pair's pending offers (blocked; no meetups since DEC96) in the same
//    transaction, with no notice (DEC95 e). A repeated block changes nothing.
//  - app.unblock_member() removes the caller's block only, and always answers 204.
//  - No Idempotency-Key: PUT and DELETE are idempotent by themselves. No audit (DEC95 f).
// Framework-free, so integration tests run it as is.
import { requireMember, type GuardContext } from "../auth/guards.ts";
import type { AppDb, Tx } from "../db/app-client.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { publicImageSet, type ImageSet } from "../media/public.ts";

export interface BlockedMember {
  id: string;
  display_name: string;
  avatar: ImageSet | null;
  college: { id: string; key: string; label_ar: string; label_en: string | null } | null;
  joined_month: string;
  student_badge: boolean;
}

/** contracts BlockedUser, with DEC89's visibility for the page (a hidden member: name only). */
export interface BlockItem {
  user: BlockedMember;
  /** The member's profile is visible (else no link, avatar or college, DEC89). */
  available: boolean;
  created_at: string;
}

export interface BlockPage {
  items: BlockItem[];
  nextCursor: string | null;
}

export interface BlocksContext extends GuardContext {
  db: AppDb;
  /** NEXT_PUBLIC_SUPABASE_URL, for the avatar URLs. */
  supabaseUrl: string;
  appSecret: string;
}

export interface BlocksRequest {
  cursor: string | null;
  limit: number;
}

interface BlockRow {
  blocked_id: string;
  display_name: string;
  visible: boolean;
  college_id: string | null;
  college_key: string | null;
  college_label_ar: string | null;
  college_label_en: string | null;
  joined_month: string;
  avatar_media_id: string | null;
  blocked_at: Date;
  blocked_key: string;
}

const COLUMNS = `blocked_id, display_name, visible, college_id, college_key, college_label_ar,
  college_label_en,
  pg_catalog.to_char(joined_at at time zone 'Asia/Riyadh', 'YYYY-MM') as joined_month,
  avatar_media_id, blocked_at, blocked_key`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The cursor is bound to this list only. */
const CURSOR_FILTERS = { list: "blocks" };

/** API064's query: the cursor and the limit (BAD_REQUEST for a malformed limit). */
export function blocksRequest(params: URLSearchParams): BlocksRequest {
  const cursor = params.get("cursor");
  return {
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

function afterOf(appSecret: string, cursor: string | null): [string, string] | [null, null] {
  if (cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, cursor, CURSOR_FILTERS);
  const [key, id] = keys;
  if (keys.length !== 2 || typeof key !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [key, id];
}

function itemOf(row: BlockRow, supabaseUrl: string): BlockItem {
  return {
    user: {
      id: row.blocked_id,
      display_name: row.display_name,
      avatar:
        row.avatar_media_id === null ? null : publicImageSet(supabaseUrl, row.avatar_media_id),
      college:
        row.college_id === null || row.college_key === null
          ? null
          : {
              id: row.college_id,
              key: row.college_key,
              label_ar: row.college_label_ar ?? "",
              label_en: row.college_label_en,
            },
      joined_month: row.joined_month,
      // Task 7.6 brings the student badge.
      student_badge: false,
    },
    available: row.visible,
    created_at: row.blocked_at.toISOString(),
  };
}

/** API064: one page of the member's own block list, newest first. */
export async function readMyBlocks(ctx: BlocksContext, request: BlocksRequest): Promise<BlockPage> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const after = afterOf(ctx.appSecret, request.cursor);
  const rows = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<BlockRow>(
      `select ${COLUMNS} from app.my_blocks($1, $2::uuid, $3)`,
      [after[0], after[1], request.limit + 1],
    );
    return result.rows;
  });
  const page = rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    items: page.map((row) => itemOf(row, ctx.supabaseUrl)),
    nextCursor:
      rows.length > request.limit && last !== undefined
        ? encodeCursor(ctx.appSecret, [last.blocked_key, last.blocked_id], CURSOR_FILTERS)
        : null,
  };
}

/** API062: blocks the member (idempotent). NOT_FOUND for a malformed id, as for an unknown one. */
export async function blockMember(ctx: BlocksContext, userId: string): Promise<void> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(userId)) throw new ApiError("NOT_FOUND");
  // DEC72: the whole body may run again; it does everything through tx, with the same input.
  await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.block_member($1)", [userId]);
  });
}

/** API063: removes the caller's block (idempotent). A malformed id has nothing to remove: 204. */
export async function unblockMember(ctx: BlocksContext, userId: string): Promise<void> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(userId)) return;
  await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.unblock_member($1)", [userId]);
  });
}

/**
 * DEC95 c: whether a block stops the session member from starting a conversation on this context
 * (no conversation of theirs on it yet). Read in the page's own transaction; false for a guest.
 */
export async function contactBlocked(
  tx: Tx,
  context: { listingId: string } | { wantedId: string },
): Promise<boolean> {
  const result = await tx.query<{ blocked: boolean }>(
    "select app.contact_blocked($1::uuid, $2::uuid) as blocked",
    "listingId" in context ? [context.listingId, null] : [null, context.wantedId],
  );
  return result.rows[0]?.blocked === true;
}
