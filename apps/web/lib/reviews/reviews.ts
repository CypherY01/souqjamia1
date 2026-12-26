// Task 6.2 (plan/task-6.2.md, DEC108): reviews. API071 (FR47, BR18, DEC16, TC19, TC50, TC51), the
// review columns of a deal (API067, API068) and API019's page (FR14, TC80, DEC88).
//  - API071 is participant level: a member, then the database's party check (a third party, an
//    unknown or a malformed id are the same 404). It takes an Idempotency-Key (201 new, 200
//    replay). The author, the subject, the subject's role and the time come from the database,
//    never the body: rating and comment only, anything else 400.
//  - DEC108 a: a review shows (to the public and to its subject) once both parties reviewed, or
//    14 days after completion. Its author sees it at once with when it shows; the subject knows
//    one arrived, without its stars or comment until then.
//  - DEC108 d: a deleted author is «عضو سابق» (no id, name or picture); a hidden one, the name.
//  - No rating or comment goes to a log, a notification, an email or an event.
// Framework-free, so integration tests run it as is.
import { isReportReason, isReviewRating, parseReviewComment, type enums } from "@souq/domain";
import { z } from "zod";
import { requireMember } from "../auth/guards.ts";
import type { ConversationsContext } from "../conversations/conversations.ts";
import type { Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { decodeCursor, encodeCursor } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { idempotencyKey } from "../http/idempotency.ts";
import type { PublicReadContext } from "../listings/public.ts";
import { publicImageSet, type ImageSet } from "../media/public.ts";
import type { Rating } from "./ratings.ts";

/**
 * API071's body (contracts ReviewInput): a number that is not one is 400 (structure); a missing
 * rating, a fraction, a number out of 1 to 5 or a long comment 422 VALIDATION_FAILED (the rules,
 * as every other body). The comment is parsed again (DEC108 e).
 */
export const ReviewBody = z.strictObject({
  rating: z.number(),
  comment: z.string().max(10_000).nullable().optional(),
});

/** contracts MyReview: the reader's own review of a deal, with when it shows (DEC108 a). */
export interface MyReview {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  shown: boolean;
  shows_at: string;
  /** DEC115 t: hidden by moderation, and the reason its author was told. */
  hidden: boolean;
  hidden_reason: enums.ReportReason | null;
}

/** contracts ReceivedReview: the other party's review of a deal; its content once shown. */
export interface ReceivedReview {
  /** Task 7.2 (DEC110 k): the review's id once shown and not hidden, for «أبلغ»; else null. */
  id: string | null;
  shown: boolean;
  shows_at: string;
  /** DEC115 t: hidden by moderation: no stars and no comment. */
  hidden: boolean;
  rating: number | null;
  comment: string | null;
  created_at: string | null;
}

/** The review columns of one deal for its reader. */
export interface DealReviews {
  mine: MyReview | null;
  received: ReceivedReview | null;
}

export const NO_REVIEWS: DealReviews = { mine: null, received: null };

/** contracts ReviewAuthor (DEC108 d). */
export interface ReviewAuthor {
  state: "visible" | "hidden" | "deleted";
  id: string | null;
  display_name: string | null;
  avatar: ImageSet | null;
}

/** contracts Review: one public review on a profile (API019). */
export interface PublicReview {
  id: string;
  deal_id: string;
  author: ReviewAuthor;
  subject_role: "seller" | "buyer";
  rating: number;
  comment: string | null;
  created_at: string;
}

export interface ProfileReviewPage {
  reviews: PublicReview[];
  nextCursor: string | null;
  rating: Rating;
}

export interface CreatedReview {
  review: MyReview;
  /** false for a retry with the same Idempotency-Key: the route answers 200 instead of 201. */
  created: boolean;
}

interface DealReviewRow {
  deal_id: string;
  mine_id: string | null;
  mine_rating: number | null;
  mine_comment: string | null;
  mine_created_at: Date | null;
  mine_shown: boolean | null;
  mine_hidden: boolean;
  mine_hidden_reason: string | null;
  publishes_at: Date | null;
  received: boolean;
  received_shown: boolean;
  received_hidden: boolean;
  received_rating: number | null;
  received_comment: string | null;
  received_created_at: Date | null;
}

interface ProfileReviewRow {
  review_id: string;
  deal_id: string;
  rating: number;
  comment: string | null;
  subject_role: "seller" | "buyer";
  created_at: Date;
  created_key: string;
  author_state: ReviewAuthor["state"];
  author_id: string | null;
  author_display_name: string | null;
  author_avatar_media_id: string | null;
}

const DEAL_REVIEW_COLUMNS = `deal_id, mine_id, mine_rating, mine_comment, mine_created_at,
  mine_shown, mine_hidden, mine_hidden_reason, publishes_at, received, received_shown,
  received_hidden, received_rating, received_comment, received_created_at`;

const PROFILE_REVIEW_COLUMNS = `review_id, deal_id, rating, comment, subject_role, created_at,
  created_key, author_state, author_id, author_display_name, author_avatar_media_id`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dealReviewsOf(row: DealReviewRow, receivedId: string | null): DealReviews {
  const showsAt = row.publishes_at?.toISOString() ?? "";
  return {
    mine:
      row.mine_id === null || row.mine_rating === null || row.mine_created_at === null
        ? null
        : {
            id: row.mine_id,
            rating: row.mine_rating,
            comment: row.mine_comment,
            created_at: row.mine_created_at.toISOString(),
            shown: row.mine_shown === true,
            shows_at: showsAt,
            hidden: row.mine_hidden,
            hidden_reason:
              row.mine_hidden_reason !== null && isReportReason(row.mine_hidden_reason)
                ? row.mine_hidden_reason
                : null,
          },
    received: row.received
      ? {
          id: row.received_shown ? receivedId : null,
          shown: row.received_shown,
          shows_at: showsAt,
          hidden: row.received_hidden,
          rating: row.received_shown ? row.received_rating : null,
          comment: row.received_shown ? row.received_comment : null,
          created_at: row.received_shown ? (row.received_created_at?.toISOString() ?? null) : null,
        }
      : null,
  };
}

/** The reader's review columns of the given deals, in the reader's transaction. */
export async function readDealReviews(
  tx: Tx,
  dealIds: readonly string[],
): Promise<Map<string, DealReviews>> {
  if (dealIds.length === 0) return new Map();
  const ids = [...new Set(dealIds)];
  const result = await tx.query<DealReviewRow>(
    `select ${DEAL_REVIEW_COLUMNS} from app.deal_reviews_for($1::uuid[])`,
    [ids],
  );
  // Task 7.2 (DEC110 k): the received review's id for «أبلغ», in the same transaction.
  const received = await tx.query<{ deal_id: string; review_id: string }>(
    "select deal_id, review_id from app.deal_received_review_ids($1::uuid[])",
    [ids],
  );
  const receivedIds = new Map(received.rows.map((row) => [row.deal_id, row.review_id]));
  return new Map(
    result.rows.map((row) => [
      row.deal_id,
      dealReviewsOf(row, receivedIds.get(row.deal_id) ?? null),
    ]),
  );
}

/** API071: the session member reviews the other party of a completed deal, once. */
export async function createReview(
  request: Request,
  ctx: ConversationsContext,
  dealId: string,
): Promise<CreatedReview> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(dealId)) throw new ApiError("NOT_FOUND");
  const key = idempotencyKey(request);
  const input = await readJson(request, ReviewBody);
  // TC50: integer stars 1 to 5 only (0, 6 and 1.5 are 422).
  if (!isReviewRating(input.rating)) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "rating", code: "out_of_range" }],
    });
  }
  const rating = input.rating;
  const comment = parseReviewComment(input.comment);
  if (!comment.ok) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "comment", code: comment.error }],
    });
  }

  // DEC72: the whole body may run again, with the same input and key; the retry finds it.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ review_id: string; created: boolean }>(
      "select review_id, created from app.create_review($1::uuid, $2::integer, $3, $4::uuid)",
      [dealId, rating, comment.value, key],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.create_review returned no row");
    const mine = (await readDealReviews(tx, [dealId])).get(dealId)?.mine ?? null;
    if (mine === null) throw new Error("the created review is not readable");
    return { review: mine, created: row.created };
  });
}

/** What API019's cursor is bound to: the profile. */
function cursorFilters(profileId: string): Record<string, unknown> {
  return { list: "profile_reviews", profile: profileId.toLowerCase() };
}

function afterOf(
  appSecret: string,
  cursor: string | null,
  profileId: string,
): [string, string] | [null, null] {
  if (cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, cursor, cursorFilters(profileId));
  const [value, id] = keys;
  if (keys.length !== 2 || typeof value !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [value, id];
}

function reviewOf(row: ProfileReviewRow, supabaseUrl: string): PublicReview {
  return {
    id: row.review_id,
    deal_id: row.deal_id,
    author: {
      state: row.author_state,
      id: row.author_state === "visible" ? row.author_id : null,
      display_name: row.author_state === "deleted" ? null : row.author_display_name,
      avatar:
        row.author_state === "visible" && row.author_avatar_media_id !== null
          ? publicImageSet(supabaseUrl, row.author_avatar_media_id)
          : null,
    },
    subject_role: row.subject_role,
    rating: row.rating,
    comment: row.comment,
    created_at: row.created_at.toISOString(),
  };
}

/** One page of a visible profile's public reviews, in the caller's transaction (API019). */
export async function profileReviewPage(
  tx: Tx,
  ctx: PublicReadContext,
  profileId: string,
  cursor: string | null,
  limit: number,
  rating: Rating,
): Promise<ProfileReviewPage> {
  const after = afterOf(ctx.appSecret, cursor, profileId);
  const result = await tx.query<ProfileReviewRow>(
    `select ${PROFILE_REVIEW_COLUMNS} from app.profile_reviews($1::uuid, $2, $3::uuid, $4)`,
    [profileId, after[0], after[1], limit + 1],
  );
  const page = result.rows.slice(0, limit);
  const last = page.at(-1);
  return {
    reviews: page.map((row) => reviewOf(row, ctx.supabaseUrl)),
    nextCursor:
      result.rows.length > limit && last !== undefined
        ? encodeCursor(ctx.appSecret, [last.created_key, last.review_id], cursorFilters(profileId))
        : null,
    rating,
  };
}
