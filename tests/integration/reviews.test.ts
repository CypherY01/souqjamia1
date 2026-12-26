// Task 6.2 (plan/task-6.2.md, DEC108): reviews, with the real server code (lib/reviews/reviews.ts,
// lib/deals/deals.ts, lib/profile/public.ts) and the real database. FR14, FR47, BR18, DEC16,
// DEC108, API019, API067, API068, API071, TC19, TC50, TC51, TC80, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { blockMember } from "../../apps/web/lib/blocks/blocks.ts";
import {
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import type { MessagesContext } from "../../apps/web/lib/conversations/messages.ts";
import { changeDeal, createDeal, readDeal, type Deal } from "../../apps/web/lib/deals/deals.ts";
import { readPublicListing } from "../../apps/web/lib/listings/public.ts";
import { createReview, type MyReview } from "../../apps/web/lib/reviews/reviews.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { profileReviews, publicProfile } from "./_harness/profile.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { closeWantedOf } from "./_harness/wanted.ts";
import { webDb } from "./_harness/web.ts";

const db = webDb();

interface Member {
  id: string;
  identity: Identity;
}

const members: string[] = [];

async function newMember(name?: string): Promise<Member> {
  const member = await signUpMember(name);
  const { identity } = await memberIdentity(member);
  members.push(member.id);
  return { id: member.id, identity };
}

let third: Member;

beforeAll(async () => {
  third = await newMember();
});

afterAll(async () => {
  // The fixtures leave the local market (conversations, deals and reviews stay: RET04, RET11).
  await dbPool().query(
    `update public.listing
        set status = 'archived', archive_reason = 'owner', archived_at = now(),
            previous_status = case when sold_at is null then 'active' else 'sold' end::public.listing_status
      where seller_id = any($1::uuid[]) and status <> 'archived'`,
    [members],
  );
  await closeWantedOf(members);
  await db.end();
  await closeDb();
});

beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL06:%' or scope like 'RL07:%' or scope like 'DEC95:%'
         or scope like 'DEC106:%'`,
  );
});

function ctx(identity: Identity | null): InboxContext & MessagesContext {
  return {
    db,
    supabaseUrl: inject("stack").apiUrl,
    signer: signer(),
    appSecret: TEST_APP_SECRET,
    traceId: trace(),
    identity: () => Promise.resolve(identity),
  };
}

function readCtx(identity: Identity | null = null) {
  return {
    db,
    traceId: trace(),
    appSecret: TEST_APP_SECRET,
    supabaseUrl: inject("stack").apiUrl,
    claims: identity?.claims ?? null,
  };
}

interface Pair {
  seller: Member;
  buyer: Member;
  listing: string;
  conversation: string;
}

async function pair(): Promise<Pair> {
  const seller = await newMember("بائع تقييمات تجريبي");
  const buyer = await newMember("مشتري تقييمات تجريبي");
  return { seller, buyer, ...(await onListing(seller, buyer)) };
}

async function onListing(
  seller: Member,
  buyer: Member,
): Promise<{ listing: string; conversation: string }> {
  const listing = await fixtureListing(seller.id, {
    title: "إعلان تقييمات تجريبي",
    priceMinor: 20_000,
  });
  const started = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(buyer.identity),
  );
  return { listing, conversation: started.conversation.id };
}

/** A pending deal of the pair (the seller records it). */
async function pendingDeal(p: { seller: Member; conversation: string }): Promise<Deal> {
  const request = new Request("http://localhost:3000/api/deals", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({ conversation_id: p.conversation }),
  });
  return (await createDeal(request, ctx(p.seller.identity))).deal;
}

/** A completed deal of the pair (the seller records it, the buyer confirms). */
async function completedDeal(p: {
  seller: Member;
  buyer: Member;
  conversation: string;
}): Promise<Deal> {
  const created = await pendingDeal(p);
  return changeDeal(
    jsonRequest(`/api/deals/${created.id}/confirm`, { expected_version: created.version }),
    ctx(p.buyer.identity),
    created.id,
    "confirm",
  );
}

function reviewOutcome(
  identity: Identity | null,
  dealId: string,
  body: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Outcome> {
  return outcome(async () => {
    const request = new Request(`http://localhost:3000/api/deals/${dealId}/reviews`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(body),
    });
    const result = await createReview(request, ctx(identity), dealId);
    return Response.json(result.review, { status: result.created ? 201 : 200 });
  });
}

async function review(
  member: Member,
  dealId: string,
  rating: number,
  comment: string | null = null,
): Promise<MyReview> {
  const result = await reviewOutcome(member.identity, dealId, { rating, comment });
  expect(result.status, JSON.stringify(result)).toBe(201);
  return result.body as MyReview;
}

/**
 * Moves a completed deal's times some days into the past, as postgres. The deal and review
 * guards refuse any change of the times (rightly), so this fixture writes them with the triggers
 * off, in its own transaction only.
 */
async function completedDaysAgo(dealId: string, days: number): Promise<void> {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      `update public.deal
          set created_at = created_at - make_interval(days => $2),
              expires_at = expires_at - make_interval(days => $2),
              seller_confirmed_at = seller_confirmed_at - make_interval(days => $2),
              buyer_confirmed_at = buyer_confirmed_at - make_interval(days => $2),
              completed_at = completed_at - make_interval(days => $2)
        where id = $1`,
      [dealId, days],
    );
    await client.query(
      `update public.review set created_at = created_at - make_interval(days => $2)
        where deal_id = $1`,
      [dealId, days],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

function notificationCount(recipient: string, key: string): Promise<string> {
  return scalar<string>(
    dbPool(),
    `select count(*)::text from public.notification where recipient_id = $1 and dedupe_key = $2`,
    [recipient, key],
  );
}

async function ratingOf(id: string): Promise<{ count: number; average: number | null }> {
  const profile = await publicProfile(db, id);
  if (profile === null) throw new Error(`no visible profile ${id}`);
  return profile.rating;
}

describe("API071: one review per party of a completed deal (FR47, BR18, DEC16, DEC108)", () => {
  it("TC19 each party reviews the other once, as seller and as buyer", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    expect(completed.capabilities.can_review).toBe(true);
    expect(completed.reviewed_by_me).toBe(false);

    const bySeller = await review(p.seller, completed.id, 4, "  تعامل جيد  ");
    expect(bySeller).toMatchObject({ rating: 4, comment: "تعامل جيد", shown: false });
    const byBuyer = await review(p.buyer, completed.id, 5);
    expect(byBuyer).toMatchObject({ rating: 5, comment: null, shown: true });

    const rows = await dbPool().query<{ author_id: string; subject_id: string; role: string }>(
      `select author_id::text, subject_id::text, subject_role as role from public.review
        where deal_id = $1 order by author_id = $2 desc`,
      [completed.id, p.seller.id],
    );
    expect(rows.rows).toEqual([
      { author_id: p.seller.id, subject_id: p.buyer.id, role: "buyer" },
      { author_id: p.buyer.id, subject_id: p.seller.id, role: "seller" },
    ]);
    const asSeller = await readDeal(ctx(p.seller.identity), completed.id);
    expect(asSeller.reviewed_by_me).toBe(true);
    expect(asSeller.capabilities.can_review).toBe(false);
    expect(asSeller.my_review).toMatchObject({ id: bySeller.id, shown: true });
  });

  it("TC51 a second review by the same party is 409 STATE_CONFLICT, and nothing changes", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const first = await review(p.buyer, completed.id, 3, "الأول");
    const again = await reviewOutcome(p.buyer.identity, completed.id, { rating: 5 });
    expect(again).toMatchObject({ status: 409, code: "STATE_CONFLICT" });
    const stored = await dbPool().query<{ rating: number; comment: string }>(
      "select rating, comment from public.review where deal_id = $1",
      [completed.id],
    );
    expect(stored.rows).toEqual([{ rating: 3, comment: "الأول" }]);
    expect(first.rating).toBe(3);
  });

  it("API071 a retry with the same Idempotency-Key is 200 with the same review; another body is 409", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const key = randomUUID();
    const first = await reviewOutcome(p.buyer.identity, completed.id, { rating: 4 }, key);
    expect(first.status).toBe(201);
    const replay = await reviewOutcome(p.buyer.identity, completed.id, { rating: 4 }, key);
    expect(replay.status).toBe(200);
    expect((replay.body as MyReview).id).toBe((first.body as MyReview).id);
    const other = await reviewOutcome(p.buyer.identity, completed.id, { rating: 2 }, key);
    expect(other).toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
  });

  it.each([
    { name: "zero stars", body: { rating: 0 }, field: "rating", status: 422 },
    { name: "six stars", body: { rating: 6 }, field: "rating", status: 422 },
    { name: "a fraction", body: { rating: 4.5 }, field: "rating", status: 422 },
    { name: "a string", body: { rating: "5" }, field: "rating", status: 400 },
    { name: "no rating", body: { comment: "بلا نجوم" }, field: "rating", status: 422 },
    {
      name: "a comment of 501",
      body: { rating: 4, comment: "ب".repeat(501) },
      field: "comment",
      status: 422,
    },
  ])(
    "TC50 $name is $status on $field, and no review is written",
    async ({ body, field, status }) => {
      const p = await pair();
      const completed = await completedDeal(p);
      const result = await reviewOutcome(p.buyer.identity, completed.id, body);
      expect(result.status).toBe(status);
      expect(result.fieldErrors?.map((error) => error.field)).toEqual([field]);
      expect(
        await scalar<string>(
          dbPool(),
          "select count(*)::text from public.review where deal_id = $1",
          [completed.id],
        ),
      ).toBe("0");
    },
  );

  it("TC50 a comment of exactly 500 is accepted; an unknown field is 400", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const extra = await reviewOutcome(p.buyer.identity, completed.id, {
      rating: 5,
      author_id: third.id,
    });
    expect(extra.status).toBe(400);
    const full = await review(p.buyer, completed.id, 5, "ت".repeat(500));
    expect(full.comment).toHaveLength(500);
  });

  it("BR18 a pending or cancelled deal is 409 STATE_CONFLICT", async () => {
    const p = await pair();
    const pending = await pendingDeal(p);
    expect(await reviewOutcome(p.seller.identity, pending.id, { rating: 5 })).toMatchObject({
      status: 409,
      code: "STATE_CONFLICT",
    });
    const cancelled = await changeDeal(
      jsonRequest(`/api/deals/${pending.id}/cancel`, { expected_version: pending.version }),
      ctx(p.buyer.identity),
      pending.id,
      "cancel",
    );
    expect(cancelled.status).toBe("cancelled");
    expect(await reviewOutcome(p.buyer.identity, pending.id, { rating: 5 })).toMatchObject({
      status: 409,
      code: "STATE_CONFLICT",
    });
  });

  it("BR18 thirty days after completion is 422 DEADLINE_PASSED; day 29 still accepts", async () => {
    const p = await pair();
    const late = await completedDeal(p);
    await completedDaysAgo(late.id, 31);
    expect(await reviewOutcome(p.buyer.identity, late.id, { rating: 5 })).toMatchObject({
      status: 422,
      code: "DEADLINE_PASSED",
    });
    expect((await readDeal(ctx(p.buyer.identity), late.id)).capabilities.can_review).toBe(false);

    const other = await onListing(p.seller, p.buyer);
    const inTime = await completedDeal({ ...p, ...other });
    await completedDaysAgo(inTime.id, 29);
    await review(p.buyer, inTime.id, 5);
  });

  it("API071 a third party, an unknown id and a malformed id are the same 404; a guest 401", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    for (const [identity, id] of [
      [third.identity, completed.id],
      [p.buyer.identity, randomUUID()],
      [p.buyer.identity, "not-a-uuid"],
    ] as const) {
      expect(await reviewOutcome(identity, id, { rating: 5 })).toMatchObject({
        status: 404,
        code: "NOT_FOUND",
      });
    }
    expect(await reviewOutcome(null, completed.id, { rating: 5 })).toMatchObject({
      status: 401,
    });
  });

  it("DEC108 c a block between the parties does not stop the review", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    await blockMember(ctx(p.seller.identity), p.buyer.id);
    await review(p.seller, completed.id, 2, "لم يلتزم بالموعد");
    await review(p.buyer, completed.id, 4);
  });

  it("DEC108 f the subject gets one review.received notification with no content", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const written = await review(p.buyer, completed.id, 1, "نص خاص لا يظهر في الإشعار");
    expect(await notificationCount(p.seller.id, `review.received:${written.id}`)).toBe("1");
    const row = await dbPool().query<{
      event_type: string;
      context_type: string;
      context_id: string;
    }>(
      `select event_type, context_type::text, context_id::text from public.notification
        where dedupe_key = $1`,
      [`review.received:${written.id}`],
    );
    expect(row.rows).toEqual([
      { event_type: "review.received", context_type: "deal", context_id: completed.id },
    ]);
    const jobs = await scalar<string>(
      dbPool(),
      `select count(*)::text from app.job where payload::text like '%' || $1 || '%'`,
      ["نص خاص"],
    );
    expect(jobs).toBe("0");
  });

  it("DEC108 h a review never changes and is never deleted, except the moderation columns", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const written = await review(p.buyer, completed.id, 5, "ثابت");
    await expect(
      dbPool().query("update public.review set rating = 1 where id = $1", [written.id]),
    ).rejects.toMatchObject({ constraint: "review_immutable" });
    await expect(
      dbPool().query("delete from public.review where id = $1", [written.id]),
    ).rejects.toMatchObject({ constraint: "review_immutable" });
    await dbPool().query(
      `update public.review set moderation_hidden_at = now(), moderation_reason = 'اختبار',
              version = version + 1 where id = $1`,
      [written.id],
    );
  });
});

describe("DEC108 a: a review shows once both reviewed or 14 days after completion", () => {
  it("DEC108 a the author sees it at once with its date; the subject knows it arrived, not what it says", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const written = await review(p.buyer, completed.id, 2, "تأخر عن الموعد");
    const showsAt = Date.parse(completed.completed_at ?? "") + 14 * 86_400_000;
    expect(Date.parse(written.shows_at)).toBe(showsAt);
    expect(written.shown).toBe(false);

    const asSeller = await readDeal(ctx(p.seller.identity), completed.id);
    expect(asSeller.review_received).toBe(true);
    expect(asSeller.received_review).toEqual({
      hidden: false,
      // Task 7.2 (DEC110 k): no id before it shows, so no «أبلغ» either.
      id: null,
      shown: false,
      shows_at: written.shows_at,
      rating: null,
      comment: null,
      created_at: null,
    });
    // Nobody else sees it yet, and it does not count.
    const page = await profileReviews(db, p.seller.id);
    expect(page?.reviews).toEqual([]);
    expect(await ratingOf(p.seller.id)).toEqual({ count: 0, average: null });

    // The subject reviews: both show at once.
    await review(p.seller, completed.id, 5);
    const after = await readDeal(ctx(p.seller.identity), completed.id);
    expect(after.received_review).toMatchObject({
      id: written.id,
      shown: true,
      rating: 2,
      comment: "تأخر عن الموعد",
    });
    expect((await readDeal(ctx(p.buyer.identity), completed.id)).my_review?.shown).toBe(true);
    expect((await profileReviews(db, p.seller.id))?.reviews.map((r) => r.id)).toEqual([written.id]);
    expect(await ratingOf(p.seller.id)).toEqual({ count: 1, average: 2 });
  });

  it("DEC108 a fourteen days after completion a lone review shows", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const written = await review(p.buyer, completed.id, 4);
    await completedDaysAgo(completed.id, 13);
    expect((await profileReviews(db, p.seller.id))?.reviews).toEqual([]);
    await completedDaysAgo(completed.id, 1);
    const page = await profileReviews(db, p.seller.id);
    expect(page?.reviews.map((r) => r.id)).toEqual([written.id]);
    expect(page?.reviews[0]).toMatchObject({ subject_role: "seller", rating: 4 });
    expect((await readDeal(ctx(p.buyer.identity), completed.id)).my_review?.shown).toBe(true);
    expect((await readDeal(ctx(p.seller.identity), completed.id)).received_review?.rating).toBe(4);
  });

  it("TC80 the count and the average (one decimal) come from the shown reviews only", async () => {
    const seller = await newMember("بائع بمتوسط");
    const buyers = [await newMember(), await newMember(), await newMember()];
    const ratings = [5, 4, 4];
    for (const [index, buyer] of buyers.entries()) {
      const p = { seller, buyer, ...(await onListing(seller, buyer)) };
      const completed = await completedDeal(p);
      await review(buyer, completed.id, ratings[index] ?? 5);
      // The first two show (both reviewed); the third waits.
      if (index < 2) await review(seller, completed.id, 5);
    }
    expect(await ratingOf(seller.id)).toEqual({ count: 2, average: 4.5 });
    // The listing page and API019 show the same numbers.
    const listing = await fixtureListing(seller.id, { title: "إعلان بمتوسط", priceMinor: 100 });
    expect((await readPublicListing(readCtx(), listing))?.seller.rating).toEqual({
      count: 2,
      average: 4.5,
    });
    expect((await profileReviews(db, seller.id))?.rating).toEqual({ count: 2, average: 4.5 });
  });

  it("DEC108 h a review hidden by moderation leaves the profile and the average", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const written = await review(p.buyer, completed.id, 1);
    await review(p.seller, completed.id, 5);
    expect(await ratingOf(p.seller.id)).toEqual({ count: 1, average: 1 });
    await dbPool().query(
      `update public.review set moderation_hidden_at = now(), moderation_reason = 'اختبار',
              version = version + 1 where id = $1`,
      [written.id],
    );
    expect(await ratingOf(p.seller.id)).toEqual({ count: 0, average: null });
    expect((await profileReviews(db, p.seller.id))?.reviews).toEqual([]);
  });

  it("DEC115 t the subject of a hidden review sees neither its stars nor its comment; the author still does", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const written = await review(p.buyer, completed.id, 1, "تعليق مسيء تجريبي");
    await review(p.seller, completed.id, 5);
    await dbPool().query(
      `update public.review set moderation_hidden_at = now(), moderation_reason = 'other',
              version = version + 1 where id = $1`,
      [written.id],
    );
    const asSubject = await readDeal(ctx(p.seller.identity), completed.id);
    expect(JSON.stringify(asSubject)).not.toContain("تعليق مسيء تجريبي");
    expect(asSubject.received_review).toMatchObject({ id: null, rating: null, comment: null });
    expect((await readDeal(ctx(p.buyer.identity), completed.id)).my_review).toMatchObject({
      id: written.id,
      rating: 1,
      comment: "تعليق مسيء تجريبي",
    });
  });
});

describe("DEC108 d: the author of a shown review", () => {
  async function shownReviewBy(author: Member, subject: Member): Promise<string> {
    const p = { seller: subject, buyer: author, ...(await onListing(subject, author)) };
    const completed = await completedDeal(p);
    const written = await review(author, completed.id, 3, "تعليق كاتب");
    await review(subject, completed.id, 4);
    return written.id;
  }

  it("DEC108 d a visible author has the name, the profile id and the picture's place", async () => {
    const subject = await newMember();
    const author = await newMember("كاتب ظاهر");
    const id = await shownReviewBy(author, subject);
    const page = await profileReviews(db, subject.id);
    expect(page?.reviews.find((r) => r.id === id)?.author).toEqual({
      state: "visible",
      id: author.id,
      display_name: "كاتب ظاهر",
      avatar: null,
    });
  });

  it("DEC108 d a suspended author has the name only, and the review still counts", async () => {
    const subject = await newMember();
    const author = await newMember("كاتب موقوف");
    const id = await shownReviewBy(author, subject);
    await dbPool().query(
      "update public.account_control set status = 'suspended', suspended_until = now() + interval '1 day' where user_id = $1",
      [author.id],
    );
    const page = await profileReviews(db, subject.id);
    expect(page?.reviews.find((r) => r.id === id)?.author).toEqual({
      state: "hidden",
      id: null,
      display_name: "كاتب موقوف",
      avatar: null,
    });
    expect(page?.rating).toEqual({ count: 1, average: 3 });
  });

  it("DEC108 d a deleted author is «عضو سابق» with no name, and the review stays in the average", async () => {
    const subject = await newMember();
    const author = await newMember("كاتب محذوف");
    const id = await shownReviewBy(author, subject);
    await dbPool().query(
      "update public.account_control set deletion_requested_at = now() where user_id = $1",
      [author.id],
    );
    await dbPool().query("update public.profile set deleted_at = now() where id = $1", [author.id]);
    const page = await profileReviews(db, subject.id);
    expect(page?.reviews.find((r) => r.id === id)?.author).toEqual({
      state: "deleted",
      id: null,
      display_name: null,
      avatar: null,
    });
    expect(page?.rating).toEqual({ count: 1, average: 3 });
  });
});

describe("API019: the profile's reviews (FR14, DEC88)", () => {
  it("API019 pages newest first with a cursor bound to the profile", async () => {
    const subject = await newMember();
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const author = await newMember();
      const p = { seller: subject, buyer: author, ...(await onListing(subject, author)) };
      const completed = await completedDeal(p);
      ids.push((await review(author, completed.id, 5)).id);
      await review(subject, completed.id, 5);
    }
    const first = await profileReviews(db, subject.id, null, 2);
    expect(first?.reviews.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    expect(first?.nextCursor).not.toBeNull();
    const second = await profileReviews(db, subject.id, first?.nextCursor ?? null, 2);
    expect(second?.reviews.map((r) => r.id)).toEqual([ids[0]]);
    expect(second?.nextCursor).toBeNull();
    const elsewhere = await outcome(async () =>
      Response.json(await profileReviews(db, third.id, first?.nextCursor ?? null, 2)),
    );
    expect(elsewhere.code).toBe("INVALID_CURSOR");
  });

  it("DEC88 a hidden profile's reviews are the generic 404 (null)", async () => {
    const p = await pair();
    await dbPool().query("update public.account_control set status = 'banned' where user_id = $1", [
      p.seller.id,
    ]);
    expect(await profileReviews(db, p.seller.id)).toBeNull();
  });
});

describe("DEC77: the new reads", () => {
  async function asCaller(identity: Identity | null, sql: string, values: unknown[]) {
    return db
      .withActor(
        identity?.claims ?? null,
        trace(),
        async (tx) => (await tx.query(sql, values)).rows,
      )
      .catch((error: unknown) => (error as { code?: string }).code);
  }

  const DEAL_REVIEWS =
    "select deal_id::text, mine_id::text, received from app.deal_reviews_for(array[$1]::uuid[])";
  const RATINGS =
    "select profile_id::text, rating_count from app.member_ratings(array[$1]::uuid[])";
  const PAGE = "select review_id::text from app.profile_reviews($1, null, null, 51)";

  it("DEC77 app.deal_reviews_for(): a third party reads no review of another pair's deal", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    await review(p.buyer, completed.id, 5);
    expect(await asCaller(p.seller.identity, DEAL_REVIEWS, [completed.id])).toEqual([
      { deal_id: completed.id, mine_id: null, received: true },
    ]);
    expect(await asCaller(third.identity, DEAL_REVIEWS, [completed.id])).toEqual([]);
  });

  it("DEC77 app.deal_reviews_for(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, DEAL_REVIEWS, [randomUUID()])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.member_ratings(): a third party counts only shown reviews, and a hidden profile has no row", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    await review(p.buyer, completed.id, 5);
    expect(await asCaller(third.identity, RATINGS, [p.seller.id])).toEqual([
      { profile_id: p.seller.id, rating_count: 0 },
    ]);
    await dbPool().query("update public.account_control set status = 'banned' where user_id = $1", [
      p.seller.id,
    ]);
    expect(await asCaller(third.identity, RATINGS, [p.seller.id])).toEqual([]);
  });

  it("DEC77 app.member_ratings(): a guest reads the same public rating as a member", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    await review(p.buyer, completed.id, 5);
    await review(p.seller, completed.id, 5);
    const asGuest = await asCaller(null, RATINGS, [p.seller.id]);
    expect(asGuest).toEqual([{ profile_id: p.seller.id, rating_count: 1 }]);
    expect(await asCaller(third.identity, RATINGS, [p.seller.id])).toEqual(asGuest);
  });

  it("DEC77 app.profile_reviews(): a third party reads no review before it shows, and none of a hidden profile", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const written = await review(p.buyer, completed.id, 5);
    expect(await asCaller(third.identity, PAGE, [p.seller.id])).toEqual([]);
    // Not even the subject reads it on the profile before it shows.
    expect(await asCaller(p.seller.identity, PAGE, [p.seller.id])).toEqual([]);
    await review(p.seller, completed.id, 5);
    expect(await asCaller(third.identity, PAGE, [p.seller.id])).toEqual([
      { review_id: written.id },
    ]);
    await dbPool().query("update public.account_control set status = 'banned' where user_id = $1", [
      p.seller.id,
    ]);
    expect(await asCaller(third.identity, PAGE, [p.seller.id])).toEqual([]);
  });

  it("DEC77 app.profile_reviews(): a guest reads the shown reviews only", async () => {
    const p = await pair();
    const completed = await completedDeal(p);
    const waiting = await review(p.buyer, completed.id, 5);
    expect(await asCaller(null, PAGE, [p.seller.id])).toEqual([]);
    await review(p.seller, completed.id, 4);
    expect(await asCaller(null, PAGE, [p.seller.id])).toEqual([{ review_id: waiting.id }]);
  });
});
