// Task 5.5 (plan/task-5.5.md, DEC93): price offers, with the real server code
// (lib/offers/offers.ts, the listing and wanted actions) and the real database. FR33 to FR36,
// FR42, FR65, BR09, BR12, BR13, BR33, BR41, RL08, DEC39, DEC46, DEC93, API057, API058, API113,
// TC14, TC15, TC43, TC44, TC45, TC73, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  readConversation,
  readMyConversations,
  inboxRequest,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import { readMessages, messagesRequest } from "../../apps/web/lib/conversations/messages.ts";
import type { MessagesContext } from "../../apps/web/lib/conversations/messages.ts";
import {
  decideOffer,
  myOffersRequest,
  readMyOffers,
  sendOffer,
  type Offer,
} from "../../apps/web/lib/offers/offers.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { editOutcome, listingRow, resetDec85, transitionOutcome } from "./_harness/listings.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import {
  closeWantedOf,
  editWantedOutcome,
  fixtureWanted,
  resetDec87,
  transitionWantedOutcome,
  wantedRow,
} from "./_harness/wanted.ts";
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
  seller = await newMember("بائع عروض تجريبي");
  buyer = await newMember("مشتري عروض تجريبي");
  buyer2 = await newMember("مشتري عروض ثان");
  third = await newMember();
});

afterAll(async () => {
  // The fixtures leave the local market (conversations, messages and offers stay: RET04).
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

// RL06 (conversations), RL08 (offers) and the edit quotas start empty in each test.
beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL06:%' or scope like 'RL07:%' or scope like 'RL08:%'`,
  );
  for (const member of [seller, buyer, buyer2]) {
    await resetDec85(member.id);
    await resetDec87(member.id);
  }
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

interface ListingOptions {
  priceMinor?: number;
  negotiable?: boolean;
}

async function listingOf(owner: Member = seller, options: ListingOptions = {}): Promise<string> {
  return fixtureListing(owner.id, {
    title: "إعلان عروض تجريبي",
    priceMinor: options.priceMinor ?? 35_000,
    negotiable: options.negotiable ?? true,
  });
}

async function start(member: Member, context: Record<string, string>): Promise<string> {
  const result = await startConversation(
    jsonRequest("/api/conversations", context),
    ctx(member.identity),
  );
  return result.conversation.id;
}

/** A listing conversation of the buyer with the seller, and its listing. */
async function onListing(
  options: ListingOptions = {},
  who: Member = buyer,
): Promise<{ id: string; listing: string }> {
  const listing = await listingOf(seller, options);
  return { id: await start(who, { listing_id: listing }), listing };
}

function sendOutcome(
  identity: Identity | null,
  id: string,
  body: Record<string, unknown>,
): Promise<Outcome> {
  return outcome(async () => {
    const result = await sendOffer(
      jsonRequest(`/api/conversations/${id}/offers`, body),
      ctx(identity),
      id,
    );
    return Response.json(result.offer, { status: result.created ? 201 : 200 });
  });
}

async function offer(member: Member, id: string, amount = 30_000): Promise<Offer> {
  const result = await sendOutcome(member.identity, id, {
    amount_minor: amount,
    client_message_id: randomUUID(),
  });
  expect(result.status, JSON.stringify(result)).toBe(201);
  return result.body as Offer;
}

function decide(
  identity: Identity | null,
  offerId: string,
  body: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Outcome> {
  return outcome(async () => {
    const request = new Request(`http://localhost:3000/api/offers/${offerId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(body),
    });
    return Response.json(await decideOffer(request, ctx(identity), offerId));
  });
}

async function offerRow(id: string): Promise<{
  status: string;
  cancel_reason: string | null;
  version: number;
  responded_at: Date | null;
}> {
  const result = await dbPool().query<{
    status: string;
    cancel_reason: string | null;
    version: number;
    responded_at: Date | null;
  }>(
    `select status::text as status, cancel_reason::text as cancel_reason, version, responded_at
       from public.offer where id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error(`no offer ${id}`);
  return row;
}

function notificationCount(recipient: string, key: string): Promise<string> {
  return scalar<string>(
    dbPool(),
    `select count(*)::text from public.notification where recipient_id = $1 and dedupe_key = $2`,
    [recipient, key],
  );
}

/** An offer whose 72 hours have passed, written as postgres with its card message (TC44). */
async function pastOffer(id: string, amount = 30_000): Promise<string> {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    const parties = await client.query<{ buyer_id: string; seller_id: string; seq: string }>(
      `update public.conversation set last_seq = last_seq + 1
        where id = $1 returning buyer_id, seller_id, last_seq::text as seq`,
      [id],
    );
    const row = parties.rows[0];
    if (row === undefined) throw new Error("no conversation");
    const created = new Date(Date.now() - 73 * 3_600_000).toISOString();
    const message = await client.query<{ id: string }>(
      `insert into public.message (conversation_id, message_seq, sender_id, type,
                                   client_message_id, created_at)
       values ($1, $2, $3, 'offer', gen_random_uuid(), $4) returning id`,
      [id, row.seq, row.buyer_id, created],
    );
    const inserted = await client.query<{ id: string }>(
      `insert into public.offer (conversation_id, message_id, buyer_id, seller_id, amount_minor,
                                 reference_minor, reference_kind, expires_at, created_at)
       values ($1, $2, $3, $4, $5, 35000, 'listing_price',
               $6::timestamptz + interval '72 hours', $6) returning id`,
      [id, message.rows[0]?.id, row.buyer_id, row.seller_id, amount, created],
    );
    await client.query("commit");
    return inserted.rows[0]?.id ?? "";
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe("API057: sending an offer (FR33, FR34, BR09)", () => {
  it("TC14 Offer zero, a negative amount and a valid amount", async () => {
    const { id } = await onListing();
    for (const amount of [0, -100]) {
      const refused = await sendOutcome(buyer.identity, id, {
        amount_minor: amount,
        client_message_id: randomUUID(),
      });
      expect(refused.status).toBe(422);
      expect(refused.fieldErrors).toEqual([{ field: "amount_minor", code: "too_small" }]);
    }
    const saved = await offer(buyer, id, 30_000);
    expect(saved).toMatchObject({
      conversation_id: id,
      buyer_id: buyer.id,
      seller_id: seller.id,
      amount_minor: 30_000,
      reference_minor: 35_000,
      reference_kind: "listing_price",
      status: "pending",
      cancel_reason: null,
      responded_at: null,
      version: 1,
    });
    expect(new Date(saved.expires_at).getTime() - new Date(saved.created_at).getTime()).toBe(
      72 * 3_600_000,
    );
    // The card is a message of the conversation, ordered by message_seq.
    const page = await readMessages(
      ctx(seller.identity),
      id,
      messagesRequest(new URLSearchParams()),
    );
    const card = page.items.find((item) => item.type === "offer");
    expect(card?.body).toBeNull();
    expect(card?.offer).toMatchObject({ id: saved.id, amount_minor: 30_000, status: "pending" });
  });

  it("TC73 Offer SAR 0.99, 1 and 50,000 at UI and API boundaries", async () => {
    const { id } = await onListing({ priceMinor: 5_000_000 });
    const tooSmall = await sendOutcome(buyer.identity, id, {
      amount_minor: 99,
      client_message_id: randomUUID(),
    });
    expect(tooSmall.fieldErrors).toEqual([{ field: "amount_minor", code: "too_small" }]);
    const tooBig = await sendOutcome(buyer.identity, id, {
      amount_minor: 5_000_001,
      client_message_id: randomUUID(),
    });
    expect(tooBig.fieldErrors).toEqual([{ field: "amount_minor", code: "too_big" }]);
    // DEC98: whole riyals, never rounded (50,000.5 riyals).
    const fraction = await sendOutcome(buyer.identity, id, {
      amount_minor: 4_999_950,
      client_message_id: randomUUID(),
    });
    expect(fraction.fieldErrors).toEqual([{ field: "amount_minor", code: "too_many_decimals" }]);
    const low = await offer(buyer, id, 100);
    expect(low.amount_minor).toBe(100);
    expect(
      (await decide(buyer.identity, low.id, { action: "withdraw", expected_version: 1 })).status,
    ).toBe(200);
    expect((await offer(buyer, id, 5_000_000)).amount_minor).toBe(5_000_000);
    // The database refuses the bounds too, whatever the server sends.
    const direct = await db
      .withActor(buyer.identity.claims, trace(), (tx) =>
        tx.query("select * from app.send_offer($1, $2, 99)", [id, randomUUID()]),
      )
      .catch((error: unknown) => (error as { code?: string }).code);
    expect(direct).toBe("VALIDATION_FAILED");
    const directFraction = await db
      .withActor(buyer.identity.claims, trace(), (tx) =>
        tx.query("select * from app.send_offer($1, $2, 35050)", [id, randomUUID()]),
      )
      .catch((error: unknown) => error as { code?: string; fieldErrors?: unknown });
    expect(directFraction).toMatchObject({
      code: "VALIDATION_FAILED",
      fieldErrors: [{ field: "amount_minor", code: "too_many_decimals" }],
    });
    const constraint = await scalar<string>(
      dbPool(),
      `select pg_get_constraintdef(oid) from pg_constraint
        where conrelid = 'public.offer'::regclass and conname = 'offer_amount_whole_riyals'`,
    );
    expect(constraint).toContain("(amount_minor % 100) = 0");
  });

  it("DEC93 d: the same client_message_id returns the saved offer; another amount is 409", async () => {
    const { id } = await onListing();
    const key = randomUUID();
    const first = await sendOutcome(buyer.identity, id, {
      amount_minor: 30_000,
      client_message_id: key,
    });
    expect(first.status).toBe(201);
    const again = await sendOutcome(buyer.identity, id, {
      amount_minor: 30_000,
      client_message_id: key,
    });
    expect(again.status).toBe(200);
    expect((again.body as Offer).id).toBe((first.body as Offer).id);
    const other = await sendOutcome(buyer.identity, id, {
      amount_minor: 31_000,
      client_message_id: key,
    });
    expect(other).toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
  });

  it("BR09: only the buyer sends; a third party is 404", async () => {
    const { id } = await onListing();
    const bySeller = await sendOutcome(seller.identity, id, {
      amount_minor: 30_000,
      client_message_id: randomUUID(),
    });
    expect(bySeller).toMatchObject({ status: 403, code: "FORBIDDEN" });
    const byThird = await sendOutcome(third.identity, id, {
      amount_minor: 30_000,
      client_message_id: randomUUID(),
    });
    expect(byThird).toMatchObject({ status: 404, code: "NOT_FOUND" });
    const guest = await sendOutcome(null, id, {
      amount_minor: 30_000,
      client_message_id: randomUUID(),
    });
    expect(guest.status).toBe(401);
  });

  it("FR33, FR42: free, non-negotiable and closed contexts refuse offers", async () => {
    const free = await onListing({ priceMinor: 0, negotiable: false });
    expect(
      await sendOutcome(buyer.identity, free.id, {
        amount_minor: 100,
        client_message_id: randomUUID(),
      }),
    ).toMatchObject({ status: 422, code: "NOT_ALLOWED_FOR_CONTEXT" });
    const fixed = await onListing({ negotiable: false });
    expect(
      await sendOutcome(buyer.identity, fixed.id, {
        amount_minor: 100,
        client_message_id: randomUUID(),
      }),
    ).toMatchObject({ code: "NOT_ALLOWED_FOR_CONTEXT" });
    const sold = await onListing();
    await dbPool().query(
      "update public.listing set status = 'sold', sold_at = now() where id = $1",
      [sold.listing],
    );
    expect(
      await sendOutcome(buyer.identity, sold.id, {
        amount_minor: 100,
        client_message_id: randomUUID(),
      }),
    ).toMatchObject({ code: "CONTEXT_CLOSED" });
    // The capabilities say why before any request.
    const detail = await readConversation(ctx(buyer.identity), fixed.id);
    expect(detail.capabilities).toMatchObject({
      can_offer: false,
      disabled_reasons: { offer: "not_negotiable" },
    });
  });

  it("a wanted request: its requester (the buyer) offers against the budget, the other decides", async () => {
    const wanted = await fixtureWanted(buyer.id, { budgetMinor: 20_000 });
    const id = await start(seller, { wanted_id: wanted });
    expect(
      await sendOutcome(seller.identity, id, {
        amount_minor: 100,
        client_message_id: randomUUID(),
      }),
    ).toMatchObject({ code: "FORBIDDEN" });
    const sent = await offer(buyer, id, 18_000);
    expect(sent).toMatchObject({ reference_minor: 20_000, reference_kind: "wanted_budget" });
    expect(
      (await decide(seller.identity, sent.id, { action: "accept", expected_version: 1 })).status,
    ).toBe(200);
    const noBudget = await fixtureWanted(buyer.id, { budgetMinor: null });
    const other = await start(seller, { wanted_id: noBudget });
    expect(
      await sendOutcome(buyer.identity, other, {
        amount_minor: 100,
        client_message_id: randomUUID(),
      }),
    ).toMatchObject({ code: "NOT_ALLOWED_FOR_CONTEXT" });
  });

  it("RL08: the eleventh offer in a conversation within the hour is 429; a retry is not counted", async () => {
    const { id } = await onListing();
    for (let n = 0; n < 10; n += 1) {
      const sent = await offer(buyer, id, 10_000 + n * 100);
      const retry = await sendOutcome(buyer.identity, id, {
        amount_minor: sent.amount_minor,
        client_message_id: await scalar<string>(
          dbPool(),
          "select client_message_id::text from public.message where id = $1",
          [sent.message_id],
        ),
      });
      expect(retry.status).toBe(200);
      expect(
        (await decide(buyer.identity, sent.id, { action: "withdraw", expected_version: 1 })).status,
      ).toBe(200);
    }
    const eleventh = await sendOutcome(buyer.identity, id, {
      amount_minor: 10_000,
      client_message_id: randomUUID(),
    });
    expect(eleventh).toMatchObject({ status: 429, code: "RATE_LIMITED" });
  });
});

describe("API058: deciding an offer (FR35, BR13)", () => {
  it("TC15 Concurrent accept and reject, then an attempted sender decision", async () => {
    const { id } = await onListing();
    const sent = await offer(buyer, id);
    const [accept, reject] = await Promise.all([
      decide(seller.identity, sent.id, { action: "accept", expected_version: 1 }),
      decide(seller.identity, sent.id, { action: "reject", expected_version: 1 }),
    ]);
    const statuses = [accept.status, reject.status].sort();
    expect(statuses).toEqual([200, 409]);
    const row = await offerRow(sent.id);
    expect(["accepted", "rejected"]).toContain(row.status);
    expect(row.version).toBe(2);
    // The sender cannot decide, whatever the state.
    expect(
      await decide(buyer.identity, sent.id, { action: "accept", expected_version: 2 }),
    ).toMatchObject({ status: 403, code: "FORBIDDEN" });
    // A third party gets the same 404 as an unknown id.
    expect(
      await decide(third.identity, sent.id, { action: "reject", expected_version: 2 }),
    ).toMatchObject({ status: 404 });
  });

  it("UC12: a true retry with the same Idempotency-Key returns the saved result", async () => {
    const { id } = await onListing();
    const sent = await offer(buyer, id);
    const key = randomUUID();
    const first = await decide(
      seller.identity,
      sent.id,
      { action: "accept", expected_version: 1 },
      key,
    );
    expect(first.status).toBe(200);
    const again = await decide(
      seller.identity,
      sent.id,
      { action: "accept", expected_version: 1 },
      key,
    );
    expect(again.status).toBe(200);
    expect((again.body as Offer).status).toBe("accepted");
    const otherBody = await decide(
      seller.identity,
      sent.id,
      { action: "reject", expected_version: 1 },
      key,
    );
    expect(otherBody).toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
    // BR12, FR36: the listing stays active; nothing is reserved.
    expect(await notificationCount(buyer.id, `offer.accepted:${sent.id}`)).toBe("1");
  });

  it("TC43 Two pending offers in one conversation and acceptance in separate conversations", async () => {
    const { id, listing } = await onListing();
    const [one, two] = await Promise.all([
      sendOutcome(buyer.identity, id, { amount_minor: 30_000, client_message_id: randomUUID() }),
      sendOutcome(buyer.identity, id, { amount_minor: 31_000, client_message_id: randomUUID() }),
    ]);
    expect([one.status, two.status].sort()).toEqual([201, 409]);
    expect([one.code, two.code]).toContain("STATE_CONFLICT");
    const pending = await readConversation(ctx(buyer.identity), id);
    expect(pending.capabilities.disabled_reasons.offer).toBe("pending_offer_exists");

    // DEC93 c: a second conversation on the same listing; both acceptances stand.
    const other = await start(buyer2, { listing_id: listing });
    const first = (one.status === 201 ? one.body : two.body) as Offer;
    const second = await offer(buyer2, other, 32_000);
    expect(
      (await decide(seller.identity, first.id, { action: "accept", expected_version: 1 })).status,
    ).toBe(200);
    expect(
      (await decide(seller.identity, second.id, { action: "accept", expected_version: 1 })).status,
    ).toBe(200);
    expect((await listingRow(listing)).status).toBe("active");
  });

  it("TC44 Withdrawal racing with acceptance and acceptance after 72 hours", async () => {
    const { id } = await onListing();
    const sent = await offer(buyer, id);
    const [withdraw, accept] = await Promise.all([
      decide(buyer.identity, sent.id, { action: "withdraw", expected_version: 1 }),
      decide(seller.identity, sent.id, { action: "accept", expected_version: 1 }),
    ]);
    expect([withdraw.status, accept.status].sort()).toEqual([200, 409]);
    expect(["withdrawn", "accepted"]).toContain((await offerRow(sent.id)).status);

    // After 72 hours: expired in every read, the acceptance is 409, and a new offer may follow.
    const late = await onListing();
    const past = await pastOffer(late.id);
    expect(
      await decide(seller.identity, past, { action: "accept", expected_version: 1 }),
    ).toMatchObject({ status: 409, code: "STATE_CONFLICT" });
    const page = await readMessages(
      ctx(buyer.identity),
      late.id,
      messagesRequest(new URLSearchParams()),
    );
    expect(page.items.find((item) => item.offer?.id === past)?.offer?.status).toBe("expired");
    expect((await offer(buyer, late.id)).status).toBe("pending");
    expect((await offerRow(past)).status).toBe("expired");
    expect(await notificationCount(buyer.id, `offer.expired:${past}`)).toBe("1");
  });

  it("DEC93 a: offer.expire writes the expiry once and tells both parties in-app", async () => {
    const { id } = await onListing();
    const past = await pastOffer(id);
    const expired = await scalar<number>(dbPool(), "select app.expire_offers(1000)");
    expect(expired).toBeGreaterThanOrEqual(1);
    expect(await offerRow(past)).toMatchObject({ status: "expired" });
    expect(await notificationCount(buyer.id, `offer.expired:${past}`)).toBe("1");
    expect(await notificationCount(seller.id, `offer.expired:${past}`)).toBe("1");
    expect(await scalar<number>(dbPool(), "select app.expire_offers(1000)")).toBe(0);
    // In-app only: no email job for an expiry.
    expect(
      await scalar<string>(
        dbPool(),
        `select count(*)::text from app.job j
           join public.notification n on n.id = (j.payload ->> 'notification_id')::uuid
          where j.kind = 'email.send' and n.dedupe_key = $1`,
        [`offer.expired:${past}`],
      ),
    ).toBe("0");
  });
});

describe("TC45 Closure or blocking races with offer acceptance", () => {
  it("the sale wins: an acceptance waiting on the listing finds it closed", async () => {
    const { id, listing } = await onListing();
    const sent = await offer(buyer, id);
    const client = await dbPool().connect();
    try {
      await client.query("begin");
      await client.query("select 1 from public.listing where id = $1 for update", [listing]);
      const accept = decide(seller.identity, sent.id, { action: "accept", expected_version: 1 });
      await sleep(400);
      await client.query(
        "update public.listing set status = 'sold', sold_at = now() where id = $1",
        [listing],
      );
      await client.query("commit");
      const result = await accept;
      expect(result.status).toBe(409);
    } finally {
      client.release();
    }
    expect(await offerRow(sent.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "context_closed",
    });
  });

  it("the acceptance wins: a sale after it keeps the accepted offer (BR41)", async () => {
    const { id, listing } = await onListing();
    const sent = await offer(buyer, id);
    expect(
      (await decide(seller.identity, sent.id, { action: "accept", expected_version: 1 })).status,
    ).toBe(200);
    const version = Number((await listingRow(listing)).version);
    expect(
      (
        await transitionOutcome(db, seller.identity, listing, {
          action: "mark_sold",
          expected_version: version,
        })
      ).status,
    ).toBe(200);
    expect((await offerRow(sent.id)).status).toBe("accepted");
  });

  it("a deletion request wins: the pending offer is cancelled before the acceptance commits", async () => {
    const { id } = await onListing({}, buyer2);
    const sent = await offer(buyer2, id);
    const client = await dbPool().connect();
    try {
      await client.query("begin");
      await client.query("select 1 from public.account_control where user_id = $1 for update", [
        buyer2.id,
      ]);
      const accept = decide(seller.identity, sent.id, { action: "accept", expected_version: 1 });
      await sleep(400);
      // DEC39 (as app.request_account_deletion() does after its lock).
      await client.query("select app.cancel_pending_for_account($1, 'account_restricted')", [
        buyer2.id,
      ]);
      await client.query("commit");
      expect((await accept).status).toBe(409);
    } finally {
      client.release();
    }
    expect(await offerRow(sent.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "account_restricted",
    });
    expect(await notificationCount(seller.id, `offer.cancelled:${sent.id}`)).toBe("1");
  });
});

describe("BR41, DEC46: changes and closures cancel pending offers", () => {
  it("a new listing price cancels pending offers (price_changed); accepted ones stay", async () => {
    const { id, listing } = await onListing();
    const other = await start(buyer2, { listing_id: listing });
    const pending = await offer(buyer, id);
    const accepted = await offer(buyer2, other);
    await decide(seller.identity, accepted.id, { action: "accept", expected_version: 1 });

    // An edit without a price change cancels nothing.
    let version = Number((await listingRow(listing)).version);
    expect(
      (
        await editOutcome(db, seller.identity, listing, {
          expected_version: version,
          title: "عنوان عروض جديد",
        })
      ).status,
    ).toBe(200);
    expect((await offerRow(pending.id)).status).toBe("pending");

    version = Number((await listingRow(listing)).version);
    expect(
      (
        await editOutcome(db, seller.identity, listing, {
          expected_version: version,
          price_minor: 34_000,
        })
      ).status,
    ).toBe(200);
    expect(await offerRow(pending.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "price_changed",
    });
    expect((await offerRow(accepted.id)).status).toBe("accepted");
    expect(await notificationCount(buyer.id, `offer.cancelled:${pending.id}`)).toBe("1");
    // The event carries the contract's fields only: never the amount.
    const events = await dbPool().query<{ payload: Record<string, unknown> }>(
      `select payload from realtime.messages
        where topic = $1 and event = 'offer.changed' order by inserted_at`,
      [`conversation:${id}`],
    );
    expect(events.rows.length).toBeGreaterThanOrEqual(2);
    for (const { payload } of events.rows) {
      expect(Object.keys(payload).sort()).toEqual(
        ["conversation_id", "id", "offer_id", "status", "type", "v", "version"].sort(),
      );
    }
    const context = await scalar<string>(
      dbPool(),
      `select count(*)::text from realtime.messages where topic = $1 and event = 'context.changed'`,
      [`conversation:${id}`],
    );
    expect(Number(context)).toBeGreaterThanOrEqual(1);
  });

  it("free or not negotiable cancels with made_free_or_fixed", async () => {
    const { id, listing } = await onListing();
    const pending = await offer(buyer, id);
    const version = Number((await listingRow(listing)).version);
    expect(
      (
        await editOutcome(db, seller.identity, listing, {
          expected_version: version,
          is_negotiable: false,
        })
      ).status,
    ).toBe(200);
    expect(await offerRow(pending.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "made_free_or_fixed",
    });
  });

  it("archiving the listing cancels with context_closed", async () => {
    const { id, listing } = await onListing();
    const pending = await offer(buyer, id);
    const version = Number((await listingRow(listing)).version);
    expect(
      (
        await transitionOutcome(db, seller.identity, listing, {
          action: "archive",
          expected_version: version,
        })
      ).status,
    ).toBe(200);
    expect(await offerRow(pending.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "context_closed",
    });
  });

  it("DEC46: another budget, no budget and a closure of the request", async () => {
    const wanted = await fixtureWanted(buyer.id, { budgetMinor: 20_000 });
    const id = await start(seller, { wanted_id: wanted });
    const first = await offer(buyer, id, 18_000);
    let version = Number((await wantedRow(wanted)).version);
    expect(
      (
        await editWantedOutcome(db, buyer.identity, wanted, {
          expected_version: version,
          budget_minor: 25_000,
        })
      ).status,
    ).toBe(200);
    expect(await offerRow(first.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "price_changed",
    });
    // The requester changed it, so the other party is told.
    expect(await notificationCount(seller.id, `offer.cancelled:${first.id}`)).toBe("1");

    const second = await offer(buyer, id, 19_000);
    version = Number((await wantedRow(wanted)).version);
    expect(
      (
        await editWantedOutcome(db, buyer.identity, wanted, {
          expected_version: version,
          budget_minor: null,
        })
      ).status,
    ).toBe(200);
    expect(await offerRow(second.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "made_free_or_fixed",
    });

    const closing = await fixtureWanted(buyer.id, { budgetMinor: 20_000 });
    const closingId = await start(seller, { wanted_id: closing });
    const third = await offer(buyer, closingId, 15_000);
    version = Number((await wantedRow(closing)).version);
    expect(
      (
        await transitionWantedOutcome(db, buyer.identity, closing, {
          action: "close",
          expected_version: version,
        })
      ).status,
    ).toBe(200);
    expect(await offerRow(third.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "context_closed",
    });
  });

  it("DEC93 f: a request past its end refuses the acceptance; wanted.expire cancels the offer", async () => {
    const wanted = await fixtureWanted(buyer.id, {
      budgetMinor: 20_000,
      ageDays: 59.9,
      expiresAfterDays: 60,
    });
    const id = await start(seller, { wanted_id: wanted });
    const sent = await offer(buyer, id, 18_000);
    await dbPool().query(
      "update public.wanted_request set expires_at = now() - interval '1 second' where id = $1",
      [wanted],
    );
    expect(
      await decide(seller.identity, sent.id, { action: "accept", expected_version: 1 }),
    ).toMatchObject({ code: "CONTEXT_CLOSED" });
    await dbPool().query("select app.expire_wanted_requests(1000)");
    expect(await offerRow(sent.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "context_closed",
    });
  });

  it("DEC39: an account restriction cancels its pending offers as buyer and seller", async () => {
    const restricted = await newMember("عضو مقيّد للعروض");
    const asBuyer = await start(restricted, { listing_id: await listingOf(seller) });
    const listing = await listingOf(restricted);
    const asSeller = await start(buyer, { listing_id: listing });
    const sentByIt = await offer(restricted, asBuyer);
    const sentToIt = await offer(buyer, asSeller);
    const accepted = await offer(buyer2, await start(buyer2, { listing_id: listing }));
    await decide(restricted.identity, accepted.id, { action: "accept", expected_version: 1 });

    const cancelled = await scalar<number>(
      dbPool(),
      "select app.cancel_pending_for_account($1, 'account_restricted')",
      [restricted.id],
    );
    expect(cancelled).toBe(2);
    for (const one of [sentByIt, sentToIt]) {
      expect(await offerRow(one.id)).toMatchObject({
        status: "cancelled",
        cancel_reason: "account_restricted",
      });
    }
    expect((await offerRow(accepted.id)).status).toBe("accepted");
    expect(await notificationCount(seller.id, `offer.cancelled:${sentByIt.id}`)).toBe("1");
    expect(await notificationCount(buyer.id, `offer.cancelled:${sentToIt.id}`)).toBe("1");
  });
});

describe("DEC93 b, h: notifications, email and the inbox preview", () => {
  it("offer.received goes to the seller with an email job; a withdrawal is in-app only", async () => {
    const { id } = await onListing();
    const sent = await offer(buyer, id);
    const jobs = (key: string) =>
      scalar<string>(
        dbPool(),
        `select count(*)::text from app.job j
           join public.notification n on n.id = (j.payload ->> 'notification_id')::uuid
          where j.kind = 'email.send' and n.dedupe_key = $1`,
        [key],
      );
    expect(await notificationCount(seller.id, `offer.received:${sent.id}`)).toBe("1");
    expect(await jobs(`offer.received:${sent.id}`)).toBe("1");
    await decide(buyer.identity, sent.id, { action: "withdraw", expected_version: 1 });
    expect(await notificationCount(seller.id, `offer.withdrawn:${sent.id}`)).toBe("1");
    expect(await jobs(`offer.withdrawn:${sent.id}`)).toBe("0");
  });

  it("the inbox shows the offer's amount as the last message", async () => {
    const { id } = await onListing();
    await offer(buyer, id, 31_000);
    const page = await readMyConversations(
      ctx(seller.identity),
      inboxRequest(new URLSearchParams()),
    );
    const row = page.items.find((item) => item.id === id);
    expect(row).toMatchObject({
      last_message_offer_amount: 31_000,
      last_message_preview: null,
      last_message_mine: false,
      unread_count: 1,
    });
  });
});

describe("API113: the member's offers", () => {
  it("lists sent and received offers in the state of now, filtered and paged", async () => {
    const lister = await newMember("مشتري قائمة العروض");
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      const { id } = await onListing({}, lister);
      ids.push((await offer(lister, id, 20_000 + n * 100)).id);
    }
    await decide(seller.identity, ids[0] ?? "", { action: "reject", expected_version: 1 });
    const sent = await readMyOffers(
      ctx(lister.identity),
      myOffersRequest(new URLSearchParams({ role: "sent", limit: "2" })),
    );
    expect(sent.items.map((item) => item.id)).toEqual([ids[2], ids[1]]);
    expect(sent.items[0]).toMatchObject({
      other_party: { id: seller.id },
      context: { type: "listing", status: "active" },
    });
    expect(sent.nextCursor).not.toBeNull();
    const next = await readMyOffers(
      ctx(lister.identity),
      myOffersRequest(
        new URLSearchParams({ role: "sent", limit: "2", cursor: sent.nextCursor ?? "" }),
      ),
    );
    expect(next.items.map((item) => item.id)).toEqual([ids[0]]);
    const rejected = await readMyOffers(
      ctx(lister.identity),
      myOffersRequest(new URLSearchParams({ role: "sent", status: "rejected" })),
    );
    expect(rejected.items.map((item) => item.id)).toEqual([ids[0]]);
    const received = await readMyOffers(
      ctx(seller.identity),
      myOffersRequest(new URLSearchParams({ role: "received", status: "pending" })),
    );
    expect(received.items.map((item) => item.id)).toEqual(expect.arrayContaining([ids[1], ids[2]]));
    // A third party sees none of them.
    const others = await readMyOffers(
      ctx(third.identity),
      myOffersRequest(new URLSearchParams({ role: "received" })),
    );
    expect(others.items.filter((item) => ids.includes(item.id))).toEqual([]);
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

  const CARDS = "select offer_id::text from app.conversation_offers($1, array[$2]::uuid[])";
  const DETAIL = "select offer_id::text from app.offer_detail($1)";
  const MINE = "select offer_id::text from app.my_offers('received', null, null, null, 51)";

  it("DEC77 app.conversation_offers(): a third party reads no offer of another pair's conversation", async () => {
    const { id } = await onListing();
    const sent = await offer(buyer, id);
    expect(await asCaller(seller.identity, CARDS, [id, sent.message_id])).toEqual([
      { offer_id: sent.id },
    ]);
    expect(await asCaller(third.identity, CARDS, [id, sent.message_id])).toEqual([]);
  });

  it("DEC77 app.conversation_offers(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, CARDS, [randomUUID(), randomUUID()])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.offer_detail(): a third party reads no offer of another pair", async () => {
    const { id } = await onListing();
    const sent = await offer(buyer, id);
    expect(await asCaller(buyer.identity, DETAIL, [sent.id])).toEqual([{ offer_id: sent.id }]);
    expect(await asCaller(third.identity, DETAIL, [sent.id])).toEqual([]);
  });

  it("DEC77 app.offer_detail(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, DETAIL, [randomUUID()])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.my_offers(): a third party reads only their own offers", async () => {
    const { id } = await onListing();
    const sent = await offer(buyer, id);
    const rows = (await asCaller(third.identity, MINE, [])) as { offer_id: string }[];
    expect(rows.map((row) => row.offer_id)).not.toContain(sent.id);
  });

  it("DEC77 app.my_offers(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, MINE, [])).toBe("UNAUTHENTICATED");
  });
});
