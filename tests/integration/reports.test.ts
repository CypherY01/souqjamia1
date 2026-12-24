// Task 7.2 (plan/task-7.2.md, DEC110): member reports, with the real server code
// (lib/reports/reports.ts, lib/media/access.ts) and the real database. API073 to API075, API041
// report_id, FR43, FR45, BR17, SEC09, RL10, RET05, DEC12, DEC43, DEC60, DEC110, TC18, TC48, TC76,
// DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { enums, REPORT_REASONS_BY_TARGET } from "@souq/domain";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { blockMember } from "../../apps/web/lib/blocks/blocks.ts";
import {
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import { sendMessage, type MessagesContext } from "../../apps/web/lib/conversations/messages.ts";
import { changeDeal, createDeal, readDeal } from "../../apps/web/lib/deals/deals.ts";
import { mediaAccess } from "../../apps/web/lib/media/access.ts";
import {
  createReport,
  myReportsRequest,
  readMyReport,
  readMyReports,
  type MyReport,
  type ReportReceipt,
} from "../../apps/web/lib/reports/reports.ts";
import { createReview } from "../../apps/web/lib/reviews/reviews.ts";
import { png } from "../fixtures/images/index.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import {
  assertRan,
  runImageProcess,
  runMediaCleanup,
  signer,
  trace,
  uploadImage,
} from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { fixtureWanted } from "./_harness/wanted.ts";
import { changeMember, webDb } from "./_harness/web.ts";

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

const SUSPEND =
  "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1";
const UNSUSPEND =
  "update public.account_control set status = 'active', suspended_until = null where user_id = $1";

afterAll(async () => {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.role_maintenance', 'on', true)");
    await client.query("delete from public.role_grant where user_id = any($1::uuid[])", [members]);
    await client.query("delete from app.admin_session where user_id = any($1::uuid[])", [members]);
    await client.query("commit");
  } finally {
    client.release();
  }
  await dbPool().query(
    "delete from public.block where blocker_id = any($1::uuid[]) or blocked_id = any($1::uuid[])",
    [members],
  );
  await dbPool().query(
    `update public.listing
        set status = 'archived', archive_reason = 'owner', archived_at = now(),
            previous_status = case when sold_at is null then 'active' else 'sold' end::public.listing_status
      where seller_id = any($1::uuid[]) and status <> 'archived'`,
    [members],
  );
  await db.end();
  await closeDb();
});

beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL06:%' or scope like 'RL07:%' or scope like 'DEC95:%'
         or scope like 'DEC106:%' or scope like 'RL09:%'`,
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

function report(
  member: Member | null,
  body: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Outcome> {
  return outcome(async () => {
    const request = new Request("http://localhost:3000/api/reports", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(body),
    });
    const result = await createReport(request, ctx(member?.identity ?? null));
    return Response.json(result.receipt, { status: result.created ? 202 : 200 });
  });
}

async function reported(
  member: Member,
  body: Record<string, unknown>,
  status = 202,
): Promise<ReportReceipt> {
  const result = await report(member, body);
  expect(result.status, JSON.stringify(result)).toBe(status);
  return result.body as ReportReceipt;
}

async function say(member: Member, conversation: string, body = "رسالة تجريبية"): Promise<string> {
  // RL07 allows 10 messages a minute per conversation: the fixtures send more.
  await dbPool().query("delete from app.rate_limit_bucket where scope like 'RL07:%'");
  const result = await sendMessage(
    jsonRequest(`/api/conversations/${conversation}/messages`, {
      client_message_id: randomUUID(),
      body,
    }),
    ctx(member.identity),
    conversation,
  );
  return result.message.id;
}

async function chatImage(member: Member, conversation: string): Promise<string> {
  const bytes = await png(320, 240);
  const { id } = await uploadImage(db, member.identity, bytes, "image/png", {
    purpose: "chat",
    width: 320,
    height: 240,
    context_id: conversation,
  });
  assertRan(await runImageProcess(id));
  return id;
}

async function sayWithImage(
  member: Member,
  conversation: string,
): Promise<{
  message: string;
  media: string;
}> {
  const media = await chatImage(member, conversation);
  await dbPool().query("delete from app.rate_limit_bucket where scope like 'RL07:%'");
  const result = await sendMessage(
    jsonRequest(`/api/conversations/${conversation}/messages`, {
      client_message_id: randomUUID(),
      media_ids: [media],
    }),
    ctx(member.identity),
    conversation,
  );
  return { message: result.message.id, media };
}

/** A seller's listing, and the buyer's conversation on it. */
async function pair(title = "إعلان بلاغات تجريبي") {
  const seller = await newMember("بائع بلاغات تجريبي");
  const buyer = await newMember("مشتري بلاغات تجريبي");
  const listing = await fixtureListing(seller.id, { title, priceMinor: 20_000, images: 2 });
  const started = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(buyer.identity),
  );
  return { seller, buyer, listing, conversation: started.conversation.id };
}

/** A completed deal of the pair where both reviewed: both reviews are shown (DEC108 a). */
async function shownReviews(p: { seller: Member; buyer: Member; conversation: string }) {
  const request = new Request("http://localhost:3000/api/deals", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({ conversation_id: p.conversation }),
  });
  const created = (await createDeal(request, ctx(p.seller.identity))).deal;
  await changeDeal(
    jsonRequest(`/api/deals/${created.id}/confirm`, { expected_version: created.version }),
    ctx(p.buyer.identity),
    created.id,
    "confirm",
  );
  async function review(member: Member, rating: number, comment: string) {
    const r = new Request(`http://localhost:3000/api/deals/${created.id}/reviews`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({ rating, comment }),
    });
    return (await createReview(r, ctx(member.identity), created.id)).review.id;
  }
  const bySeller = await review(p.seller, 5, "مشترٍ ممتاز");
  const byBuyer = await review(p.buyer, 2, "تعليق تجريبي للبلاغ");
  return { deal: created.id, bySeller, byBuyer };
}

async function evidence(reportId: string) {
  const result = await dbPool().query<{
    position: number;
    content: Record<string, unknown>;
    message_seq: string | null;
    is_reported: boolean;
    media_ids: string[];
  }>(
    `select position, content, message_seq::text, is_reported, media_ids
       from public.report_evidence where report_id = $1 order by position`,
    [reportId],
  );
  return result.rows;
}

function notificationsOf(memberId: string): Promise<string> {
  return scalar<string>(
    dbPool(),
    "select count(*)::text from public.notification where recipient_id = $1",
    [memberId],
  );
}

describe("TC18: a report on each of the six target types (DEC110 a, e)", () => {
  it("TC18 a member reports a listing, a request, a conversation, a message, a review and a member", async () => {
    const p = await pair();
    const message = await say(p.seller, p.conversation, "رسالة من البائع");
    const wanted = await fixtureWanted(p.seller.id, { title: "طلب بلاغات تجريبي" });
    const reviews = await shownReviews(p);

    const listing = await reported(p.buyer, {
      target_type: "listing",
      target_id: p.listing,
      reason: "misleading_price",
    });
    expect(listing).toEqual({
      id: expect.any(String) as string,
      status: "received",
      duplicate: false,
      can_block: false,
    });
    await reported(p.buyer, { target_type: "wanted", target_id: wanted, reason: "spam" });
    const conversation = await reported(p.buyer, {
      target_type: "conversation",
      target_id: p.conversation,
      reason: "harassment",
      details: "  إساءة متكررة في المحادثة  ",
    });
    expect(conversation.can_block).toBe(true);
    await reported(p.buyer, { target_type: "message", target_id: message, reason: "fraud" });
    // The seller reports the buyer's review of them (shown: both reviewed).
    await reported(p.seller, {
      target_type: "review",
      target_id: reviews.byBuyer,
      reason: "inappropriate_content",
    });
    const user = await reported(p.buyer, {
      target_type: "user",
      target_id: p.seller.id,
      reason: "other",
      details: "حساب يطلب الدفع قبل اللقاء",
    });
    expect(user.can_block).toBe(true);

    const page = await readMyReports(
      ctx(p.buyer.identity),
      myReportsRequest(new URLSearchParams()),
    );
    expect(page.items.map((item) => [item.target_type, item.target_label, item.status])).toEqual([
      ["user", "بائع بلاغات تجريبي", "received"],
      ["message", "بائع بلاغات تجريبي", "received"],
      ["conversation", "بائع بلاغات تجريبي", "received"],
      ["wanted", "طلب بلاغات تجريبي", "received"],
      ["listing", "إعلان بلاغات تجريبي", "received"],
    ]);
    // The details are stored NFC and trimmed; the audit has no reason, details or evidence.
    expect(
      await scalar<string>(dbPool(), "select details from public.report where id = $1", [
        conversation.id,
      ]),
    ).toBe("إساءة متكررة في المحادثة");
    expect(
      await scalar<string>(
        dbPool(),
        `select metadata_minimal::text from app.audit_event
          where action = 'report.created' and target_id = $1`,
        [conversation.id],
      ),
    ).toBe("{}");
  });

  it("TC18 «سبب آخر» needs details of 10 characters; unknown fields are 400", async () => {
    const p = await pair();
    const base = { target_type: "listing", target_id: p.listing };
    const none = await report(p.buyer, { ...base, reason: "other" });
    expect([none.status, none.fieldErrors]).toEqual([
      422,
      [{ field: "details", code: "required" }],
    ]);
    const short = await report(p.buyer, { ...base, reason: "other", details: "قصير" });
    expect([short.status, short.fieldErrors]).toEqual([
      422,
      [{ field: "details", code: "too_small" }],
    ]);
    const long = await report(p.buyer, { ...base, reason: "fraud", details: "أ".repeat(2001) });
    expect(long.fieldErrors).toEqual([{ field: "details", code: "too_big" }]);
    expect((await report(p.buyer, { ...base, reason: "fraud", extra: true })).status).toBe(400);
    expect((await report(p.buyer, { ...base, reason: "rude" })).status).toBe(400);
    expect((await report(p.buyer, { ...base, target_type: "page", reason: "fraud" })).status).toBe(
      400,
    );
  });
});

describe("DEC110 n: the reason fits the target type", () => {
  it("DEC110 n the server refuses a reason that does not fit the type", async () => {
    const p = await pair();
    const price = await report(p.buyer, {
      target_type: "user",
      target_id: p.seller.id,
      reason: "misleading_price",
    });
    expect([price.status, price.code, price.fieldErrors]).toEqual([
      422,
      "VALIDATION_FAILED",
      [{ field: "reason", code: "not_allowed_for_target" }],
    ]);
    const goods = await report(p.buyer, {
      target_type: "user",
      target_id: p.seller.id,
      reason: "illegal_goods",
    });
    expect(goods.fieldErrors).toEqual([{ field: "reason", code: "not_allowed_for_target" }]);
  });

  it("DEC110 n the database's table equals REPORT_REASONS_BY_TARGET", async () => {
    const result = await dbPool().query<{ type: string; reason: string; allowed: boolean }>(
      `select t::text as type, r::text as reason,
              app.report_reason_allowed(t, r) as allowed
         from unnest(enum_range(null::public.report_target_type)) t
        cross join unnest(enum_range(null::public.report_reason)) r`,
    );
    expect(result.rows).toHaveLength(enums.ReportTargetType.length * enums.ReportReason.length);
    for (const row of result.rows) {
      const allowed = REPORT_REASONS_BY_TARGET[row.type as enums.ReportTargetType].includes(
        row.reason as enums.ReportReason,
      );
      expect([row.type, row.reason, row.allowed]).toEqual([row.type, row.reason, allowed]);
    }
  });

  it("DEC110 n the CHECK refuses a direct insert of a reason that does not fit", async () => {
    const p = await pair();
    await expect(
      dbPool().query(
        `insert into public.report (reporter_id, target_type, target_id, reason)
         values ($1, 'review', $2, 'spam')`,
        [p.buyer.id, randomUUID()],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});

describe("TC48: the same target within 24 hours, and BR17", () => {
  it("TC48 the same target within 24 hours returns the first report, uncounted, whatever the reason", async () => {
    const p = await pair();
    const first = await reported(p.buyer, {
      target_type: "listing",
      target_id: p.listing,
      reason: "fraud",
    });
    const again = await reported(
      p.buyer,
      { target_type: "listing", target_id: p.listing, reason: "spam" },
      200,
    );
    expect(again).toMatchObject({ id: first.id, duplicate: true });
    expect(
      await scalar<string>(
        dbPool(),
        "select count(*)::text from public.report where reporter_id = $1",
        [p.buyer.id],
      ),
    ).toBe("1");
    // A retry with the same Idempotency-Key returns the same answer; another body is 409.
    const key = randomUUID();
    const body = { target_type: "user", target_id: p.seller.id, reason: "fraud" };
    const once = await report(p.buyer, body, key);
    const twice = await report(p.buyer, body, key);
    expect([once.status, twice.status]).toEqual([202, 200]);
    expect((twice.body as ReportReceipt).id).toBe((once.body as ReportReceipt).id);
    expect((await report(p.buyer, { ...body, reason: "spam" }, key)).code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );
  });

  it("TC48 after 24 hours the same target makes a new report", async () => {
    const p = await pair();
    const first = await reported(p.buyer, {
      target_type: "listing",
      target_id: p.listing,
      reason: "fraud",
    });
    await dbPool().query(
      "update public.report set created_at = created_at - interval '25 hours' where id = $1",
      [first.id],
    );
    const second = await reported(p.buyer, {
      target_type: "listing",
      target_id: p.listing,
      reason: "fraud",
    });
    expect(second.id).not.toBe(first.id);
    expect(second.duplicate).toBe(false);
  });

  it("TC48 the reported member gets no notice and reads nothing of the report (BR17)", async () => {
    const p = await pair();
    const before = await notificationsOf(p.seller.id);
    await reported(p.buyer, { target_type: "user", target_id: p.seller.id, reason: "fraud" });
    await reported(p.buyer, { target_type: "listing", target_id: p.listing, reason: "fraud" });
    expect(await notificationsOf(p.seller.id)).toBe(before);
    const seen = await readMyReports(
      ctx(p.seller.identity),
      myReportsRequest(new URLSearchParams()),
    );
    expect(seen.items).toEqual([]);
  });
});

describe("TC76: «بلاغاتي» (API074, API075)", () => {
  it("TC76 the reporter reads their own reports only; a third party gets NOT_FOUND", async () => {
    const p = await pair();
    const receipt = await reported(p.buyer, {
      target_type: "listing",
      target_id: p.listing,
      reason: "illegal_goods",
    });
    const mine = await readMyReport(ctx(p.buyer.identity), receipt.id);
    expect(mine).toEqual<MyReport>({
      id: receipt.id,
      target_type: "listing",
      target_label: "إعلان بلاغات تجريبي",
      reason: "illegal_goods",
      status: "received",
      outcome: null,
      created_at: expect.any(String) as string,
      closed_at: null,
    });
    const third = await newMember();
    const refused = await outcome(async () =>
      Response.json(await readMyReport(ctx(third.identity), receipt.id)),
    );
    expect(refused.code).toBe("NOT_FOUND");
    const guest = await outcome(async () =>
      Response.json(await readMyReport(ctx(null), receipt.id)),
    );
    expect(guest.code).toBe("UNAUTHENTICATED");
  });

  it("TC76 the status in the reporter's words, the filter and the pages", async () => {
    const p = await pair();
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const listing = await fixtureListing(p.seller.id, { title: `إعلان صفحات ${String(i)}` });
      ids.push(
        (await reported(p.buyer, { target_type: "listing", target_id: listing, reason: "spam" }))
          .id,
      );
    }
    await dbPool().query(
      "update public.report set status = 'dismissed', closed_at = now() where id = $1",
      [ids[0]],
    );
    await dbPool().query("update public.report set status = 'in_review' where id = $1", [ids[1]]);
    const closed = await readMyReports(
      ctx(p.buyer.identity),
      myReportsRequest(new URLSearchParams({ status: "closed" })),
    );
    expect(closed.items.map((item) => [item.id, item.status, item.outcome])).toEqual([
      [ids[0], "closed", "no_violation"],
    ]);
    const first = await readMyReports(
      ctx(p.buyer.identity),
      myReportsRequest(new URLSearchParams({ limit: "2" })),
    );
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await readMyReports(
      ctx(p.buyer.identity),
      myReportsRequest(new URLSearchParams({ limit: "2", cursor: first.nextCursor ?? "" })),
    );
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual([...ids].reverse());
    const bad = await outcome(async () =>
      Response.json(
        await readMyReports(
          ctx(p.buyer.identity),
          myReportsRequest(new URLSearchParams({ status: "actioned" })),
        ),
      ),
    );
    expect(bad.status).toBe(400);
  });
});

describe("DEC110 d: who reports and what", () => {
  it("DEC110 d one's own content is SELF_ACTION", async () => {
    const p = await pair();
    const mine = await say(p.buyer, p.conversation);
    const reviews = await shownReviews(p);
    for (const body of [
      { target_type: "listing", target_id: p.listing, reason: "fraud" },
      { target_type: "user", target_id: p.seller.id, reason: "fraud" },
      { target_type: "review", target_id: reviews.bySeller, reason: "fraud" },
    ]) {
      expect((await report(p.seller, body)).code).toBe("SELF_ACTION");
    }
    expect(
      (await report(p.buyer, { target_type: "message", target_id: mine, reason: "fraud" })).code,
    ).toBe("SELF_ACTION");
  });

  it("DEC110 d a hidden, unseen or unknown target is the same NOT_FOUND", async () => {
    const p = await pair();
    const third = await newMember();
    const hidden = await fixtureListing(p.seller.id, { title: "إعلان مخفي", hidden: true });
    const message = await say(p.seller, p.conversation);
    for (const body of [
      { target_type: "listing", target_id: hidden, reason: "fraud" },
      { target_type: "listing", target_id: randomUUID(), reason: "fraud" },
      { target_type: "conversation", target_id: p.conversation, reason: "fraud" },
      { target_type: "message", target_id: message, reason: "fraud" },
      { target_type: "user", target_id: randomUUID(), reason: "fraud" },
    ]) {
      expect((await report(third, body)).code).toBe("NOT_FOUND");
    }
  });

  it("DEC110 d a review is reported only once shown (DEC108 a)", async () => {
    const p = await pair();
    const request = new Request("http://localhost:3000/api/deals", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({ conversation_id: p.conversation }),
    });
    const created = (await createDeal(request, ctx(p.seller.identity))).deal;
    await changeDeal(
      jsonRequest(`/api/deals/${created.id}/confirm`, { expected_version: created.version }),
      ctx(p.buyer.identity),
      created.id,
      "confirm",
    );
    const r = new Request(`http://localhost:3000/api/deals/${created.id}/reviews`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({ rating: 1, comment: null }),
    });
    const hidden = (await createReview(r, ctx(p.buyer.identity), created.id)).review.id;
    expect(
      (await report(p.seller, { target_type: "review", target_id: hidden, reason: "fraud" })).code,
    ).toBe("NOT_FOUND");
    // The deal page offers «أبلغ» on a received review only once shown.
    const deal = await readDeal(ctx(p.seller.identity), created.id);
    expect(deal.received_review?.id).toBeNull();
  });

  it("DEC12 a block does not stop a report; can_block is false once blocked", async () => {
    const p = await pair();
    await say(p.seller, p.conversation);
    await blockMember(ctx(p.buyer.identity), p.seller.id);
    const receipt = await reported(p.buyer, {
      target_type: "conversation",
      target_id: p.conversation,
      reason: "harassment",
    });
    expect(receipt.can_block).toBe(false);
    // The blocked member reports too.
    await reported(p.seller, {
      target_type: "conversation",
      target_id: p.conversation,
      reason: "harassment",
    });
  });

  it("DEC110 l can_block is false for a member without a shared conversation", async () => {
    const reporter = await newMember();
    const other = await newMember("عضو بلا محادثة");
    const receipt = await reported(reporter, {
      target_type: "user",
      target_id: other.id,
      reason: "spam",
    });
    expect(receipt.can_block).toBe(false);
  });

  it("DEC110 d a guest is UNAUTHENTICATED and a suspended member ACCOUNT_RESTRICTED", async () => {
    const p = await pair();
    const body = { target_type: "listing", target_id: p.listing, reason: "fraud" };
    expect((await report(null, body)).code).toBe("UNAUTHENTICATED");
    await changeMember(p.buyer.id, SUSPEND);
    try {
      expect((await report(p.buyer, body)).code).toBe("ACCOUNT_RESTRICTED");
    } finally {
      await changeMember(p.buyer.id, UNSUSPEND);
    }
  });
});

describe("RL10: 10 new reports in a moving 24 hours (DEC110 c)", () => {
  it("RL10 the eleventh new report in 24 hours is RATE_LIMITED; a duplicate still answers", async () => {
    const seller = await newMember();
    const reporter = await newMember();
    const listings: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      listings.push(await fixtureListing(seller.id, { title: `إعلان حد البلاغات ${String(i)}` }));
    }
    for (const listing of listings.slice(0, 10)) {
      await reported(reporter, { target_type: "listing", target_id: listing, reason: "spam" });
    }
    const limited = await report(reporter, {
      target_type: "listing",
      target_id: listings[10],
      reason: "spam",
    });
    expect([limited.status, limited.code]).toEqual([429, "RATE_LIMITED"]);
    expect(limited.retryAfter).toBeGreaterThan(0);
    await reported(
      reporter,
      { target_type: "listing", target_id: listings[0], reason: "fraud" },
      200,
    );
  });
});

describe("DEC43 and DEC60: the evidence", () => {
  it("DEC43 a message report keeps the 10 messages before as text and the message with its images", async () => {
    const p = await pair();
    for (let i = 1; i <= 11; i += 1) {
      await say(i % 2 === 0 ? p.seller : p.buyer, p.conversation, `رسالة رقم ${String(i)}`);
    }
    const reportedImage = await sayWithImage(p.seller, p.conversation);
    const receipt = await reported(p.buyer, {
      target_type: "message",
      target_id: reportedImage.message,
      reason: "inappropriate_content",
    });
    const rows = await evidence(receipt.id);
    expect(rows).toHaveLength(11);
    expect(rows.slice(0, 10).every((row) => !row.is_reported && row.media_ids.length === 0)).toBe(
      true,
    );
    expect(rows.slice(0, 10).map((row) => row.content.body)).toEqual(
      Array.from({ length: 10 }, (_, i) => `رسالة رقم ${String(i + 2)}`),
    );
    expect(rows[10]).toMatchObject({
      position: 11,
      is_reported: true,
      media_ids: [reportedImage.media],
      message_seq: "12",
    });
  });

  it("DEC60 a conversation report keeps the last 10 messages with their images", async () => {
    const p = await pair();
    const image = await sayWithImage(p.buyer, p.conversation);
    for (let i = 1; i <= 10; i += 1) {
      await say(p.seller, p.conversation, `سياق ${String(i)}`);
    }
    const receipt = await reported(p.buyer, {
      target_type: "conversation",
      target_id: p.conversation,
      reason: "spam",
    });
    const rows = await evidence(receipt.id);
    expect(rows).toHaveLength(10);
    expect(rows.every((row) => !row.is_reported)).toBe(true);
    // The image message is the 11th from the end: not kept.
    expect(rows.flatMap((row) => row.media_ids)).not.toContain(image.media);

    const fresh = await pair();
    const kept = await sayWithImage(fresh.seller, fresh.conversation);
    const second = await reported(fresh.buyer, {
      target_type: "conversation",
      target_id: fresh.conversation,
      reason: "spam",
    });
    expect((await evidence(second.id)).map((row) => row.media_ids)).toEqual([[kept.media]]);
  });

  it("DEC110 e the listing, review and member snapshots", async () => {
    const p = await pair();
    const reviews = await shownReviews(p);
    const listing = await reported(p.buyer, {
      target_type: "listing",
      target_id: p.listing,
      reason: "fraud",
    });
    const [listingRow] = await evidence(listing.id);
    expect(listingRow?.content).toMatchObject({
      title: "إعلان بلاغات تجريبي",
      price_minor: 20_000,
      // The completed deal made it sold (DEC106 a); a sold listing is still reported.
      status: "sold",
      seller_id: p.seller.id,
    });
    expect(listingRow?.media_ids).toHaveLength(2);
    const review = await reported(p.seller, {
      target_type: "review",
      target_id: reviews.byBuyer,
      reason: "harassment",
    });
    expect((await evidence(review.id))[0]?.content).toMatchObject({
      rating: 2,
      comment: "تعليق تجريبي للبلاغ",
      author_id: p.buyer.id,
    });
    const user = await reported(p.buyer, {
      target_type: "user",
      target_id: p.seller.id,
      reason: "fraud",
    });
    expect((await evidence(user.id))[0]?.content).toEqual({
      display_name: "بائع بلاغات تجريبي",
      user_id: p.seller.id,
    });
    // The evidence never changes.
    await expect(
      dbPool().query("update public.report_evidence set content = '{}' where report_id = $1", [
        user.id,
      ]),
    ).rejects.toMatchObject({ message: "report evidence never changes" });
  });
});

describe("SEC09: evidence images through API041 (DEC110 t)", () => {
  async function staffMember(): Promise<Member> {
    const owner = await newMember("مالك بلاغات تجريبي");
    const moderator = await newMember("مشرف بلاغات تجريبي");
    const client = await dbPool().connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.role_maintenance', 'on', true)");
      await client.query(
        `insert into public.role_grant (user_id, role, granted_by, reason)
         values ($1, 'owner', null, 'integration test owner')`,
        [owner.id],
      );
      await client.query("commit");
    } finally {
      client.release();
    }
    await dbPool().query(
      `insert into public.role_grant (user_id, role, granted_by, reason)
       values ($1, 'moderator', $2, 'integration test moderator')`,
      [moderator.id, owner.id],
    );
    return moderator;
  }

  function access(member: Member, media: string, body: Record<string, unknown>) {
    return outcome(async () =>
      Response.json(
        await mediaAccess(
          jsonRequest(`/api/media/${media}/access`, body),
          media,
          ctx(member.identity),
        ),
      ),
    );
  }

  it("SEC09 staff open an evidence image for 60 seconds, audited; anyone else gets NOT_FOUND", async () => {
    const p = await pair();
    const image = await sayWithImage(p.seller, p.conversation);
    const receipt = await reported(p.buyer, {
      target_type: "message",
      target_id: image.message,
      reason: "inappropriate_content",
    });
    const moderator = await staffMember();
    const opened = await access(moderator, image.media, { report_id: receipt.id });
    expect(opened.status).toBe(200);
    const link = opened.body as { url: string; expires_at: string };
    expect(new Date(link.expires_at).getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    expect(
      await scalar<string>(
        dbPool(),
        `select count(*)::text from app.audit_event
          where action = 'report.evidence_viewed' and target_id = $1 and actor_id = $2`,
        [receipt.id, moderator.id],
      ),
    ).toBe("1");
    const third = await newMember();
    for (const member of [p.buyer, p.seller, third]) {
      expect((await access(member, image.media, { report_id: receipt.id })).code).toBe("NOT_FOUND");
    }
    // An image not in that report's evidence is NOT_FOUND for staff too.
    const other = await sayWithImage(p.seller, p.conversation);
    expect((await access(moderator, other.media, { report_id: receipt.id })).code).toBe(
      "NOT_FOUND",
    );
  });

  it("RET05 media.cleanup keeps an expired image while a report holds it", async () => {
    const p = await pair();
    const image = await sayWithImage(p.seller, p.conversation);
    const receipt = await reported(p.buyer, {
      target_type: "message",
      target_id: image.message,
      reason: "fraud",
    });
    await dbPool().query(
      "update public.media_asset set expires_at = now() - interval '1 hour' where id = $1",
      [image.media],
    );
    await runMediaCleanup();
    expect(
      await scalar<string>(dbPool(), "select status::text from public.media_asset where id = $1", [
        image.media,
      ]),
    ).not.toBe("deleted");
    await dbPool().query(
      `update public.report set status = 'dismissed', closed_at = now() - interval '366 days'
        where id = $1`,
      [receipt.id],
    );
    await runMediaCleanup();
    expect(
      await scalar<string>(dbPool(), "select status::text from public.media_asset where id = $1", [
        image.media,
      ]),
    ).toBe("deleted");
  });
});

describe("DEC77: the report read functions", () => {
  async function asCaller(identity: Identity | null, sql: string, values: unknown[]) {
    return db
      .withActor(
        identity?.claims ?? null,
        trace(),
        async (tx) => (await tx.query(sql, values)).rows,
      )
      .catch((error: unknown) => (error as { message?: string }).message);
  }

  it("DEC77 app.my_reports(): a third party reads only their own reports", async () => {
    const p = await pair();
    await reported(p.buyer, { target_type: "listing", target_id: p.listing, reason: "fraud" });
    const third = await newMember();
    expect(
      await asCaller(
        third.identity,
        "select report_id from app.my_reports(null, null, null, 10)",
        [],
      ),
    ).toEqual([]);
    expect(
      await asCaller(
        p.buyer.identity,
        "select reason from app.my_reports(null, null, null, 10)",
        [],
      ),
    ).toEqual([{ reason: "fraud" }]);
  });

  it("DEC77 app.my_reports(): a guest is UNAUTHENTICATED", async () => {
    expect(
      await asCaller(null, "select report_id from app.my_reports(null, null, null, 10)", []),
    ).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.my_report(): a third party reads no row", async () => {
    const p = await pair();
    const receipt = await reported(p.buyer, {
      target_type: "listing",
      target_id: p.listing,
      reason: "fraud",
    });
    const third = await newMember();
    expect(
      await asCaller(third.identity, "select report_id from app.my_report($1::uuid)", [receipt.id]),
    ).toEqual([]);
    expect(
      await asCaller(p.seller.identity, "select report_id from app.my_report($1::uuid)", [
        receipt.id,
      ]),
    ).toEqual([]);
  });

  it("DEC77 app.my_report(): a guest is UNAUTHENTICATED", async () => {
    expect(
      await asCaller(null, "select report_id from app.my_report($1::uuid)", [randomUUID()]),
    ).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.deal_received_review_ids(): a third party reads no row of another pair's deal", async () => {
    const p = await pair();
    const reviews = await shownReviews(p);
    const third = await newMember();
    const sql = "select review_id from app.deal_received_review_ids($1::uuid[])";
    expect(await asCaller(third.identity, sql, [[reviews.deal]])).toEqual([]);
    expect(await asCaller(p.seller.identity, sql, [[reviews.deal]])).toEqual([
      { review_id: reviews.byBuyer },
    ]);
  });

  it("DEC77 app.deal_received_review_ids(): a guest is UNAUTHENTICATED", async () => {
    expect(
      await asCaller(null, "select review_id from app.deal_received_review_ids($1::uuid[])", [
        [randomUUID()],
      ]),
    ).toBe("UNAUTHENTICATED");
  });
});
