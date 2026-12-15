// Task 6.1 (plan/task-6.1.md, DEC106): deals, with the real server code (lib/deals/deals.ts, the
// conversation and block code) and the real database. FR66, BR30, BR35, DEC16, DEC33, DEC39,
// DEC40, DEC56, DEC106, API066 to API070, TC36, TC78, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { blockMember, unblockMember } from "../../apps/web/lib/blocks/blocks.ts";
import {
  readConversation,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  messagesRequest,
  readMessages,
  sendMessage,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import {
  changeDeal,
  createDeal,
  myDealsRequest,
  readDeal,
  readMyDeals,
  type Deal,
} from "../../apps/web/lib/deals/deals.ts";
import { sendOffer } from "../../apps/web/lib/offers/offers.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { listingRow } from "./_harness/listings.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { closeWantedOf, fixtureWanted, wantedRow } from "./_harness/wanted.ts";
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

let seller: Member;
let buyer: Member;
let buyer2: Member;
let third: Member;

beforeAll(async () => {
  seller = await newMember("بائع صفقات تجريبي");
  buyer = await newMember("مشتري صفقات تجريبي");
  buyer2 = await newMember("مشتري صفقات ثان");
  third = await newMember();
});

afterAll(async () => {
  // The fixtures leave the local market (conversations, messages and deals stay: RET04).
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

// RL06, RL07, RL08, the block quota and DEC106's quota start empty in each test.
beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL06:%' or scope like 'RL07:%' or scope like 'RL08:%'
         or scope like 'DEC95:%' or scope like 'DEC106:%'`,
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

async function start(member: Member, context: Record<string, string>): Promise<string> {
  const result = await startConversation(
    jsonRequest("/api/conversations", context),
    ctx(member.identity),
  );
  return result.conversation.id;
}

/** A listing of the seller and the buyer's conversation on it. */
async function onListing(who: Member = buyer): Promise<{ id: string; listing: string }> {
  const listing = await fixtureListing(seller.id, {
    title: "إعلان صفقات تجريبي",
    priceMinor: 35_000,
    negotiable: true,
  });
  return { id: await start(who, { listing_id: listing }), listing };
}

function createOutcome(
  identity: Identity | null,
  conversationId: string,
  key: string = randomUUID(),
): Promise<Outcome> {
  return outcome(async () => {
    const request = new Request("http://localhost:3000/api/deals", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({ conversation_id: conversationId }),
    });
    const result = await createDeal(request, ctx(identity));
    return Response.json(result.deal, { status: result.created ? 201 : 200 });
  });
}

async function deal(member: Member, conversationId: string): Promise<Deal> {
  const result = await createOutcome(member.identity, conversationId);
  expect(result.status, JSON.stringify(result)).toBe(201);
  return result.body as Deal;
}

function changeOutcome(
  identity: Identity | null,
  id: string,
  action: "confirm" | "cancel",
  body: Record<string, unknown>,
): Promise<Outcome> {
  return outcome(async () =>
    Response.json(
      await changeDeal(jsonRequest(`/api/deals/${id}/${action}`, body), ctx(identity), id, action),
    ),
  );
}

async function dealRow(id: string): Promise<{
  status: string;
  cancel_reason: string | null;
  version: number;
  buyer_confirmed_at: Date | null;
}> {
  const result = await dbPool().query<{
    status: string;
    cancel_reason: string | null;
    version: number;
    buyer_confirmed_at: Date | null;
  }>(
    `select status::text as status, cancel_reason::text as cancel_reason, version,
            buyer_confirmed_at
       from public.deal where id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error(`no deal ${id}`);
  return row;
}

function notificationCount(recipient: string, key: string): Promise<string> {
  return scalar<string>(
    dbPool(),
    `select count(*)::text from public.notification where recipient_id = $1 and dedupe_key = $2`,
    [recipient, key],
  );
}

/**
 * Moves a deal's seven days into the past (DEC16), as postgres. deal_transition_guard refuses any
 * change of the times (rightly), so this fixture writes them with the triggers off, in its own
 * transaction only.
 */
async function pastDue(id: string): Promise<void> {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      `update public.deal
          set created_at = created_at - interval '8 days',
              expires_at = created_at - interval '8 days' + interval '7 days',
              seller_confirmed_at = created_at - interval '8 days'
        where id = $1`,
      [id],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** Marks a listing sold some days ago, with all of its columns, as postgres. */
async function soldDaysAgo(listing: string, days: number): Promise<void> {
  await dbPool().query(
    `update public.listing
        set created_at = now() - make_interval(days => $2 + 5),
            status = 'sold', sold_at = now() - make_interval(days => $2)
      where id = $1`,
    [listing, days],
  );
}

describe("API066 to API070: the deal (FR66, DEC33, DEC106)", () => {
  it("TC36 the seller records, the buyer confirms: completed and the listing sold", async () => {
    const { id, listing } = await onListing();
    const created = await deal(seller, id);
    expect(created).toMatchObject({
      status: "pending",
      role: "seller",
      seller_id: seller.id,
      buyer_id: buyer.id,
      conversation_id: id,
      my_review: null,
    });
    expect(created.seller_confirmed_at).not.toBeNull();
    expect(created.capabilities).toMatchObject({ can_confirm: false, can_cancel: true });
    // DEC16: seven days.
    expect(Date.parse(created.expires_at) - Date.parse(created.created_at)).toBe(7 * 86_400_000);
    expect(await notificationCount(buyer.id, `deal.created:${created.id}`)).toBe("1");

    const asBuyer = await readDeal(ctx(buyer.identity), created.id);
    expect(asBuyer.role).toBe("buyer");
    expect(asBuyer.capabilities).toMatchObject({ can_confirm: true, can_cancel: true });

    const confirmed = await changeOutcome(buyer.identity, created.id, "confirm", {
      expected_version: created.version,
    });
    expect(confirmed.status, JSON.stringify(confirmed)).toBe(200);
    expect(confirmed.body).toMatchObject({ status: "completed" });
    expect((confirmed.body as Deal).completed_at).not.toBeNull();
    expect((confirmed.body as Deal).capabilities.review_deadline).not.toBeNull();
    expect((await listingRow(listing)).status).toBe("sold");
    expect(await notificationCount(seller.id, `deal.completed:${created.id}`)).toBe("1");
  });

  it("DEC106 d: the deal message carries its card in API054", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    const page = await readMessages(
      ctx(buyer.identity),
      id,
      messagesRequest(new URLSearchParams()),
    );
    const card = page.items.find((message) => message.type === "deal");
    expect(card?.sender_id).toBe(seller.id);
    expect(card?.body).toBeNull();
    expect(card?.deal).toMatchObject({ id: created.id, status: "pending" });
    expect(card?.deal?.capabilities.can_confirm).toBe(true);
  });

  it("API066 the same Idempotency-Key returns the same deal with 200", async () => {
    const { id } = await onListing();
    const key = randomUUID();
    const first = await createOutcome(seller.identity, id, key);
    const again = await createOutcome(seller.identity, id, key);
    expect([first.status, again.status]).toEqual([201, 200]);
    expect((again.body as Deal).id).toBe((first.body as Deal).id);
  });

  it("DEC33: only the seller records; the buyer is FORBIDDEN, a third party and a guest 404/401", async () => {
    const { id } = await onListing();
    expect((await createOutcome(buyer.identity, id)).code).toBe("FORBIDDEN");
    expect((await createOutcome(third.identity, id)).code).toBe("NOT_FOUND");
    expect((await createOutcome(null, id)).status).toBe(401);
    // A malformed body field is refused before anything is written.
    const extra = await outcome(async () => {
      const request = new Request("http://localhost:3000/api/deals", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
        body: JSON.stringify({ conversation_id: id, buyer_id: third.id }),
      });
      return Response.json((await createDeal(request, ctx(seller.identity))).deal);
    });
    expect(extra.status).toBe(400);
  });

  it("DEC106 f, BR35: a second deal on the same listing from another conversation is 409", async () => {
    const { id, listing } = await onListing();
    const other = await start(buyer2, { listing_id: listing });
    await deal(seller, id);
    const second = await createOutcome(seller.identity, other);
    expect([second.status, second.code]).toEqual([409, "STATE_CONFLICT"]);
    const detail = await readConversation(ctx(seller.identity), other);
    expect(detail.capabilities.disabled_reasons.deal).toBe("deal_exists");
  });

  it("TC36 two creations at once on one listing: one deal", async () => {
    const { id, listing } = await onListing();
    const other = await start(buyer2, { listing_id: listing });
    const results = await Promise.all([
      createOutcome(seller.identity, id),
      createOutcome(seller.identity, other),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(
      await scalar<string>(
        dbPool(),
        "select count(*)::text from public.deal where listing_id = $1 and status <> 'cancelled'",
        [listing],
      ),
    ).toBe("1");
  });

  it("TC36 a confirmation and a cancellation at once: one wins, the other is 409", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    const results = await Promise.all([
      changeOutcome(buyer.identity, created.id, "confirm", { expected_version: created.version }),
      changeOutcome(seller.identity, created.id, "cancel", { expected_version: created.version }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(["completed", "cancelled"]).toContain((await dealRow(created.id)).status);
  });

  it("DEC56: a cancellation's reason comes from the caller; a stale version is 409", async () => {
    const { id } = await onListing();
    const first = await deal(seller, id);
    expect(
      (await changeOutcome(buyer.identity, first.id, "cancel", { expected_version: 1 })).status,
    ).toBe(200);
    expect(await dealRow(first.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "by_buyer",
    });
    expect(await notificationCount(seller.id, `deal.cancelled:${first.id}`)).toBe("1");
    // A cancelled deal frees the listing for a new one.
    const second = await deal(seller, id);
    expect(
      (await changeOutcome(seller.identity, second.id, "cancel", { expected_version: 1 })).status,
    ).toBe(200);
    expect((await dealRow(second.id)).cancel_reason).toBe("by_seller");
    expect(
      (await changeOutcome(buyer.identity, second.id, "confirm", { expected_version: 2 })).code,
    ).toBe("STATE_CONFLICT");
    // No reason field in the body (DEC56).
    const third_ = await deal(seller, id);
    expect(
      (
        await changeOutcome(seller.identity, third_.id, "cancel", {
          expected_version: 1,
          reason: "timeout",
        })
      ).status,
    ).toBe(400);
  });

  it("DEC33: the seller cannot confirm; a third party gets 404 on read, confirm and cancel", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    expect(
      (await changeOutcome(seller.identity, created.id, "confirm", { expected_version: 1 })).code,
    ).toBe("FORBIDDEN");
    const read = await outcome(async () =>
      Response.json(await readDeal(ctx(third.identity), created.id)),
    );
    expect(read.code).toBe("NOT_FOUND");
    for (const action of ["confirm", "cancel"] as const) {
      expect(
        (await changeOutcome(third.identity, created.id, action, { expected_version: 1 })).code,
      ).toBe("NOT_FOUND");
    }
    expect((await changeOutcome(null, created.id, "cancel", { expected_version: 1 })).status).toBe(
      401,
    );
  });

  it("FR36: completion cancels the listing's pending offers in every conversation", async () => {
    const { id, listing } = await onListing();
    const other = await start(buyer2, { listing_id: listing });
    const sent = await outcome(async () => {
      const result = await sendOffer(
        jsonRequest(`/api/conversations/${other}/offers`, {
          amount_minor: 30_000,
          client_message_id: randomUUID(),
        }),
        ctx(buyer2.identity),
        other,
      );
      return Response.json(result.offer, { status: 201 });
    });
    expect(sent.status).toBe(201);
    const created = await deal(seller, id);
    await changeOutcome(buyer.identity, created.id, "confirm", { expected_version: 1 });
    const offerId = (sent.body as { id: string }).id;
    expect(
      await scalar<string>(dbPool(), "select status::text from public.offer where id = $1", [
        offerId,
      ]),
    ).toBe("cancelled");
    // The owner's addition 1: the other conversation knows a deal exists elsewhere.
    const elsewhere = await readConversation(ctx(buyer2.identity), other);
    expect(elsewhere.context.status).toBe("sold");
    expect(elsewhere.capabilities.can_offer).toBe(false);
  });
});

describe("DEC106 a, DEC40: which contexts take a deal", () => {
  it("DEC106 a a listing sold 29 days ago takes a deal, 31 days ago CONTEXT_CLOSED", async () => {
    const recent = await onListing();
    await soldDaysAgo(recent.listing, 29);
    const ok = await deal(seller, recent.id);
    // DEC106 b: completion leaves a sold listing as it is.
    await changeOutcome(buyer.identity, ok.id, "confirm", { expected_version: 1 });
    expect((await listingRow(recent.listing)).status).toBe("sold");

    const old = await onListing();
    await soldDaysAgo(old.listing, 31);
    expect((await createOutcome(seller.identity, old.id)).code).toBe("CONTEXT_CLOSED");
  });

  it("DEC106 a an archived or a hidden listing is CONTEXT_CLOSED", async () => {
    const archived = await onListing();
    await dbPool().query(
      `update public.listing
          set status = 'archived', previous_status = 'active', archive_reason = 'owner',
              archived_at = now()
        where id = $1`,
      [archived.listing],
    );
    expect((await createOutcome(seller.identity, archived.id)).code).toBe("CONTEXT_CLOSED");
    const hidden = await onListing();
    await dbPool().query("update public.listing set moderation_hidden_at = now() where id = $1", [
      hidden.listing,
    ]);
    expect((await createOutcome(seller.identity, hidden.id)).code).toBe("CONTEXT_CLOSED");
  });

  it("TC78 a wanted request's deal: no listing, the requester confirms, the request found", async () => {
    const wanted = await fixtureWanted(buyer.id, { budgetMinor: 20_000 });
    const id = await start(seller, { wanted_id: wanted });
    const created = await deal(seller, id);
    expect(created.context.type).toBe("wanted");
    expect(
      await scalar<string | null>(
        dbPool(),
        "select listing_id::text from public.deal where id = $1",
        [created.id],
      ),
    ).toBeNull();
    const confirmed = await changeOutcome(buyer.identity, created.id, "confirm", {
      expected_version: 1,
    });
    expect(confirmed.status).toBe(200);
    expect((await wantedRow(wanted)).status).toBe("found");
  });

  it("DEC40 a request closed 29 days ago takes a deal, 31 days ago CONTEXT_CLOSED", async () => {
    for (const [days, expected] of [
      [29, 201],
      [31, 422],
    ] as const) {
      const wanted = await fixtureWanted(buyer.id, {});
      const id = await start(seller, { wanted_id: wanted });
      await dbPool().query(
        `update public.wanted_request
            set created_at = now() - make_interval(days => $2 + 1),
                expires_at = now() - make_interval(days => $2 + 1) + interval '30 days',
                status = 'closed', closed_reason = 'owner',
                first_closed_at = now() - make_interval(days => $2),
                closed_at = now() - make_interval(days => $2)
          where id = $1`,
        [wanted, days],
      );
      const result = await createOutcome(seller.identity, id);
      expect(result.status, `${String(days)} days: ${JSON.stringify(result)}`).toBe(expected);
      if (expected === 201) {
        // DEC106 b: a closed request stays closed on completion.
        await changeOutcome(buyer.identity, (result.body as Deal).id, "confirm", {
          expected_version: 1,
        });
        expect((await wantedRow(wanted)).status).toBe("closed");
      } else {
        expect(result.code).toBe("CONTEXT_CLOSED");
      }
    }
  });
});

describe("DEC106 g, DEC16: seven days", () => {
  it("DEC106 g past seven days: cancelled with timeout in reads, confirm is DEADLINE_PASSED", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    await pastDue(created.id);
    const read = await readDeal(ctx(buyer.identity), created.id);
    expect(read).toMatchObject({ status: "cancelled", cancel_reason: "timeout" });
    expect(read.capabilities).toMatchObject({ can_confirm: false, can_cancel: false });
    const late = await changeOutcome(buyer.identity, created.id, "confirm", {
      expected_version: 1,
    });
    expect([late.status, late.code]).toEqual([422, "DEADLINE_PASSED"]);
    // The listing takes a new deal (the past one no longer counts).
    expect((await createOutcome(seller.identity, id)).status).toBe(201);
  });

  it("DEC106 g deal.expire writes the cancellation once and tells both parties in-app", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    await pastDue(created.id);
    expect(await scalar<number>(dbPool(), "select app.expire_deals(1000)")).toBeGreaterThanOrEqual(
      1,
    );
    expect(await dealRow(created.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "timeout",
    });
    expect(await notificationCount(buyer.id, `deal.expired:${created.id}`)).toBe("1");
    expect(await notificationCount(seller.id, `deal.expired:${created.id}`)).toBe("1");
    expect(await scalar<number>(dbPool(), "select app.expire_deals(1000)")).toBe(0);
    expect(await notificationCount(buyer.id, `deal.expired:${created.id}`)).toBe("1");
  });

  it("DEC106 c ten new deals an hour per seller, then RATE_LIMITED", async () => {
    // The seller's bucket already holds ten creations in this window.
    await dbPool().query(
      `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
       values ('DEC106:hour', sha256(convert_to($1, 'UTF8')),
               app.rate_limit_window_start(interval '1 hour'), 10, now() + interval '2 hours')`,
      [seller.id],
    );
    const { id } = await onListing();
    const result = await createOutcome(seller.identity, id);
    expect([result.status, result.code]).toEqual([429, "RATE_LIMITED"]);
    expect(result.retryAfter).toBeGreaterThan(0);
  });
});

describe("BR30, DEC39 and the owner's addition 2: blocks and restrictions", () => {
  it("BR30 a block refuses a new deal; a pending one stays, and both may confirm and cancel", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    await blockMember(ctx(buyer.identity), seller.id);
    expect((await dealRow(created.id)).status).toBe("pending");
    const detail = await readConversation(ctx(seller.identity), id);
    expect(detail.capabilities.disabled_reasons.deal).toBe("blocked");
    // The card keeps its buttons; messages stay refused.
    const page = await readMessages(
      ctx(buyer.identity),
      id,
      messagesRequest(new URLSearchParams()),
    );
    expect(page.items.find((message) => message.type === "deal")?.deal?.capabilities).toMatchObject(
      { can_confirm: true, can_cancel: true },
    );
    const message = await outcome(async () => {
      const sent = await sendMessage(
        jsonRequest(`/api/conversations/${id}/messages`, {
          body: "رسالة بعد الحظر",
          client_message_id: randomUUID(),
        }),
        ctx(buyer.identity),
        id,
      );
      return Response.json(sent.message);
    });
    expect(message.code).toBe("BLOCKED");
    expect(
      (await changeOutcome(buyer.identity, created.id, "confirm", { expected_version: 1 })).status,
    ).toBe(200);
    await unblockMember(ctx(buyer.identity), seller.id);
  });

  it("BR30 a block refuses API066 with BLOCKED; cancelling stays possible", async () => {
    const { id } = await onListing();
    await blockMember(ctx(seller.identity), buyer.id);
    expect((await createOutcome(seller.identity, id)).code).toBe("BLOCKED");
    await unblockMember(ctx(seller.identity), buyer.id);
    const created = await deal(seller, id);
    await blockMember(ctx(seller.identity), buyer.id);
    expect(
      (await changeOutcome(seller.identity, created.id, "cancel", { expected_version: 1 })).status,
    ).toBe(200);
    await unblockMember(ctx(seller.identity), buyer.id);
  });

  it("DEC39 app.cancel_pending_for_account cancels the account's pending deals", async () => {
    const restricted = await newMember("عضو مقيّد للصفقات");
    const { id } = await onListing(restricted);
    const created = await deal(seller, id);
    await dbPool().query("select app.cancel_pending_for_account($1, 'account_restricted')", [
      restricted.id,
    ]);
    expect(await dealRow(created.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "account_restricted",
    });
    expect(await notificationCount(seller.id, `deal.cancelled:${created.id}`)).toBe("1");
  });

  it("a suspended seller cannot record a deal (ACCOUNT_RESTRICTED)", async () => {
    const suspended = await newMember("بائع موقوف للصفقات");
    const listing = await fixtureListing(suspended.id, { title: "إعلان بائع موقوف" });
    const id = await start(buyer, { listing_id: listing });
    await dbPool().query(
      "update public.account_control set status = 'suspended', suspended_until = now() + interval '1 day' where user_id = $1",
      [suspended.id],
    );
    expect((await createOutcome(suspended.identity, id)).code).toBe("ACCOUNT_RESTRICTED");
    await dbPool().query(
      "update public.account_control set status = 'active', suspended_until = null where user_id = $1",
      [suspended.id],
    );
  });
});

describe("contracts/realtime.md: deal.changed", () => {
  it("carries the contract's fields only", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    await changeOutcome(buyer.identity, created.id, "confirm", { expected_version: 1 });
    const events = await dbPool().query<{ payload: Record<string, unknown> }>(
      `select payload from realtime.messages
        where topic = $1 and event = 'deal.changed' order by inserted_at`,
      [`conversation:${id}`],
    );
    expect(events.rows.length).toBeGreaterThanOrEqual(2);
    for (const { payload } of events.rows) {
      expect(Object.keys(payload).sort()).toEqual(
        ["conversation_id", "deal_id", "id", "status", "type", "v", "version"].sort(),
      );
    }
  });
});

describe("API067: «صفقاتي»", () => {
  it("lists the member's deals as seller and buyer, filtered by status; a third party sees none", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    const asSeller = await readMyDeals(ctx(seller.identity), myDealsRequest(new URLSearchParams()));
    expect(asSeller.items.map((item) => item.id)).toContain(created.id);
    const asBuyer = await readMyDeals(
      ctx(buyer.identity),
      myDealsRequest(new URLSearchParams({ status: "pending" })),
    );
    expect(asBuyer.items.find((item) => item.id === created.id)?.role).toBe("buyer");
    const completed = await readMyDeals(
      ctx(buyer.identity),
      myDealsRequest(new URLSearchParams({ status: "completed" })),
    );
    expect(completed.items.map((item) => item.id)).not.toContain(created.id);
    const others = await readMyDeals(ctx(third.identity), myDealsRequest(new URLSearchParams()));
    expect(others.items.map((item) => item.id)).not.toContain(created.id);
  });

  it("DEC107 b: «منتهية» lists the deals cancelled with timeout, «ملغاة» the others, never both", async () => {
    const byBuyer = await deal(seller, (await onListing()).id);
    expect(
      (await changeOutcome(buyer.identity, byBuyer.id, "cancel", { expected_version: 1 })).status,
    ).toBe(200);
    // One past due and still stored pending (DEC106 g), one already written by deal.expire.
    const pastPending = await deal(seller, (await onListing()).id);
    await pastDue(pastPending.id);
    const written = await deal(seller, (await onListing()).id);
    await pastDue(written.id);
    await scalar(dbPool(), "select app.expire_deals(1000)");
    async function idsOf(status: string): Promise<string[]> {
      const page = await readMyDeals(
        ctx(buyer.identity),
        myDealsRequest(new URLSearchParams({ status, limit: "50" })),
      );
      return page.items.map((item) => item.id);
    }
    const expired = await idsOf("expired");
    const cancelled = await idsOf("cancelled");
    expect(expired).toEqual(expect.arrayContaining([pastPending.id, written.id]));
    expect(expired).not.toContain(byBuyer.id);
    expect(cancelled).toContain(byBuyer.id);
    expect(cancelled).not.toContain(pastPending.id);
    expect(cancelled).not.toContain(written.id);
    expect(await idsOf("pending")).not.toContain(pastPending.id);
    const bad = await outcome(async () =>
      Response.json(
        await readMyDeals(
          ctx(buyer.identity),
          myDealsRequest(new URLSearchParams({ status: "timeout" })),
        ),
      ),
    );
    expect([bad.status, bad.code]).toEqual([400, "BAD_REQUEST"]);
  });

  it("pages with a cursor bound to the filter", async () => {
    for (let index = 0; index < 3; index += 1) await deal(seller, (await onListing()).id);
    const first = await readMyDeals(
      ctx(seller.identity),
      myDealsRequest(new URLSearchParams({ limit: "2" })),
    );
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const next = await readMyDeals(
      ctx(seller.identity),
      myDealsRequest(new URLSearchParams({ limit: "2", cursor: first.nextCursor ?? "" })),
    );
    expect(next.items.map((item) => item.id)).not.toContain(first.items[0]?.id);
    const wrongFilter = await outcome(async () =>
      Response.json(
        await readMyDeals(
          ctx(seller.identity),
          myDealsRequest(
            new URLSearchParams({ limit: "2", status: "pending", cursor: first.nextCursor ?? "" }),
          ),
        ),
      ),
    );
    expect(wrongFilter.code).toBe("INVALID_CURSOR");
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

  const CARDS = "select deal_id::text from app.conversation_deals($1, array[$2]::uuid[])";
  const DETAIL = "select deal_id::text from app.deal_detail($1)";
  const MINE = "select deal_id::text from app.my_deals(null, null, null, 51)";

  async function messageOf(dealId: string): Promise<string> {
    return scalar<string>(dbPool(), "select message_id::text from public.deal where id = $1", [
      dealId,
    ]);
  }

  it("DEC77 app.conversation_deals(): a third party reads no deal of another pair's conversation", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    const message = await messageOf(created.id);
    expect(await asCaller(buyer.identity, CARDS, [id, message])).toEqual([{ deal_id: created.id }]);
    expect(await asCaller(third.identity, CARDS, [id, message])).toEqual([]);
  });

  it("DEC77 app.conversation_deals(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, CARDS, [randomUUID(), randomUUID()])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.deal_detail(): a third party reads no deal of another pair", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    expect(await asCaller(buyer.identity, DETAIL, [created.id])).toEqual([{ deal_id: created.id }]);
    expect(await asCaller(third.identity, DETAIL, [created.id])).toEqual([]);
  });

  it("DEC77 app.deal_detail(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, DETAIL, [randomUUID()])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.my_deals(): a third party reads only their own deals", async () => {
    const { id } = await onListing();
    const created = await deal(seller, id);
    const rows = (await asCaller(third.identity, MINE, [])) as { deal_id: string }[];
    expect(rows.map((row) => row.deal_id)).not.toContain(created.id);
  });

  it("DEC77 app.my_deals(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, MINE, [])).toBe("UNAUTHENTICATED");
  });
});
