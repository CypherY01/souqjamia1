// Task 5.7 (plan/task-5.7.md, DEC95): blocks between members, with the real server code
// (lib/blocks/blocks.ts, the conversation, message, offer, meetup and upload paths) and the real
// database. FR44, FR63, FR79, BR16, BR30, DEC12, DEC39, DEC92, DEC95, API062, API063, API064,
// TC17, TC45, TC49, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  blockMember,
  blocksRequest,
  contactBlocked,
  readMyBlocks,
  unblockMember,
} from "../../apps/web/lib/blocks/blocks.ts";
import {
  readConversation,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  markRead,
  messagesRequest,
  readMessages,
  sendMessage,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import { decideMeetup, proposeMeetup, type Meetup } from "../../apps/web/lib/meetups/meetups.ts";
import { decideOffer, sendOffer, type Offer } from "../../apps/web/lib/offers/offers.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { authorize, signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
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

let point: string;

const HOUR = 3_600_000;

const SUSPEND =
  "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1";
const UNSUSPEND =
  "update public.account_control set status = 'active', suspended_until = null where user_id = $1";
const HIDE = "update public.account_control set deletion_requested_at = now() where user_id = $1";
const UNHIDE = "update public.account_control set deletion_requested_at = null where user_id = $1";

beforeAll(async () => {
  point = await scalar<string>(
    dbPool(),
    "select id::text from public.meeting_point where is_active order by kind, display_order limit 1",
  );
});

afterAll(async () => {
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
      where scope like 'RL06:%' or scope like 'RL07:%' or scope like 'RL08:%'
         or scope like 'DEC95:%'`,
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

/** A pair with a conversation on a fresh negotiable listing of the seller's. */
async function pair(): Promise<{ seller: Member; buyer: Member; id: string; listing: string }> {
  const seller = await newMember("بائع حظر تجريبي");
  const buyer = await newMember("مشتري حظر تجريبي");
  const listing = await fixtureListing(seller.id, {
    title: "إعلان حظر تجريبي",
    priceMinor: 35_000,
    negotiable: true,
  });
  const started = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(buyer.identity),
  );
  return { seller, buyer, id: started.conversation.id, listing };
}

function block(member: Member, userId: string): Promise<Outcome> {
  return outcome(async () => {
    await blockMember(ctx(member.identity), userId);
    return new Response(null, { status: 204 });
  });
}

function unblock(member: Member, userId: string): Promise<Outcome> {
  return outcome(async () => {
    await unblockMember(ctx(member.identity), userId);
    return new Response(null, { status: 204 });
  });
}

function send(member: Member, id: string, body = "رسالة تجريبية"): Promise<Outcome> {
  return outcome(async () => {
    const result = await sendMessage(
      jsonRequest(`/api/conversations/${id}/messages`, { client_message_id: randomUUID(), body }),
      ctx(member.identity),
      id,
    );
    return Response.json(result.message, { status: result.created ? 201 : 200 });
  });
}

function offerOutcome(member: Member, id: string, amount = 30_000): Promise<Outcome> {
  return outcome(async () => {
    const result = await sendOffer(
      jsonRequest(`/api/conversations/${id}/offers`, {
        amount_minor: amount,
        client_message_id: randomUUID(),
      }),
      ctx(member.identity),
      id,
    );
    return Response.json(result.offer, { status: result.created ? 201 : 200 });
  });
}

function decide(member: Member, path: "offers" | "meetups", id: string, body: object) {
  return outcome(async () => {
    const request = new Request(`http://localhost:3000/api/${path}/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify(body),
    });
    return Response.json(
      path === "offers"
        ? await decideOffer(request, ctx(member.identity), id)
        : await decideMeetup(request, ctx(member.identity), id),
    );
  });
}

function proposeOutcome(member: Member, id: string): Promise<Outcome> {
  return outcome(async () => {
    const request = new Request(`http://localhost:3000/api/conversations/${id}/meetups`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({
        location_id: point,
        scheduled_at: new Date(Date.now() + 3 * HOUR).toISOString(),
        timezone: "Asia/Riyadh",
      }),
    });
    const result = await proposeMeetup(request, ctx(member.identity), id);
    return Response.json(result.meetup, { status: result.created ? 201 : 200 });
  });
}

async function rowOf(table: "offer" | "meetup", id: string) {
  const result = await dbPool().query<{ status: string; cancel_reason: string | null }>(
    `select status::text as status, cancel_reason::text as cancel_reason
       from public.${table} where id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error(`no ${table} ${id}`);
  return row;
}

function notificationsSince(recipients: string[], since: Date): Promise<string> {
  return scalar<string>(
    dbPool(),
    `select count(*)::text from public.notification
      where recipient_id = any($1::uuid[]) and created_at >= $2`,
    [recipients, since],
  );
}

describe("API062: blocking a member (TC17, BR30, DEC95)", () => {
  it("TC17 a block cancels pending offers and future meetups and stops every new action both ways", async () => {
    const { seller, buyer, id } = await pair();
    expect((await send(buyer, id)).status).toBe(201);
    const pending = await offerOutcome(buyer, id);
    expect(pending.status).toBe(201);
    const proposed = await proposeOutcome(seller, id);
    expect(proposed.status).toBe(201);
    const accepted = await proposeOutcome(buyer, id);
    const acceptedId = (accepted.body as Meetup).id;
    expect(
      (await decide(seller, "meetups", acceptedId, { action: "accept", expected_version: 1 }))
        .status,
    ).toBe(200);

    const since = await scalar<Date>(dbPool(), "select clock_timestamp()");
    expect((await block(buyer, seller.id)).status).toBe(204);

    expect(await rowOf("offer", (pending.body as Offer).id)).toEqual({
      status: "cancelled",
      cancel_reason: "blocked",
    });
    expect(await rowOf("meetup", (proposed.body as Meetup).id)).toEqual({
      status: "cancelled",
      cancel_reason: "blocked",
    });
    expect(await rowOf("meetup", acceptedId)).toEqual({
      status: "cancelled",
      cancel_reason: "blocked",
    });
    // DEC95 e: no notice of the cancellations to either party (so no email either).
    expect(await notificationsSince([seller.id, buyer.id], since)).toBe("0");

    for (const member of [buyer, seller]) {
      expect((await send(member, id)).code).toBe("BLOCKED");
      expect((await proposeOutcome(member, id)).code).toBe("BLOCKED");
    }
    expect((await offerOutcome(buyer, id)).code).toBe("BLOCKED");
    const image = await outcome(async () =>
      Response.json(
        await authorize(db, seller.identity, {
          purpose: "chat",
          bytes: 1000,
          mime: "image/png",
          width: 10,
          height: 10,
          context_id: id,
        }),
      ),
    );
    expect(image.code).toBe("BLOCKED");
  });

  it("TC17 reading, the read cursor and the history stay for both parties (UC14)", async () => {
    const { seller, buyer, id } = await pair();
    expect((await send(seller, id, "قبل الحظر")).status).toBe(201);
    expect((await block(seller, buyer.id)).status).toBe(204);
    for (const member of [buyer, seller]) {
      const page = await readMessages(
        ctx(member.identity),
        id,
        messagesRequest(new URLSearchParams()),
      );
      expect(page.items.length).toBeGreaterThan(0);
    }
    const read = await markRead(
      jsonRequest(`/api/conversations/${id}/read`, { mark_all: true }),
      ctx(buyer.identity),
      id,
    );
    expect(read.last_read_seq).toBeGreaterThan(0);
  });

  it("DEC95 b both parties see blocked, and only the blocker sees blocked_by_me", async () => {
    const { seller, buyer, id } = await pair();
    expect((await block(seller, buyer.id)).status).toBe(204);
    const mine = await readConversation(ctx(seller.identity), id);
    const theirs = await readConversation(ctx(buyer.identity), id);
    expect(mine.blocked_by_me).toBe(true);
    expect(theirs.blocked_by_me).toBe(false);
    for (const detail of [mine, theirs]) {
      expect(detail.capabilities).toMatchObject({
        can_message: false,
        can_offer: false,
        can_propose_meetup: false,
        disabled_reasons: { message: "blocked", offer: "blocked", meetup: "blocked" },
      });
    }
  });

  it("DEC95 c a new conversation is BLOCKED; the existing one is returned and «تواصل» stays for it", async () => {
    const { seller, buyer, listing } = await pair();
    const other = await fixtureListing(seller.id, { title: "إعلان آخر للحظر" });
    expect((await block(seller, buyer.id)).status).toBe(204);
    const refused = await outcome(async () =>
      Response.json(
        await startConversation(
          jsonRequest("/api/conversations", { listing_id: other }),
          ctx(buyer.identity),
        ),
      ),
    );
    expect(refused.code).toBe("BLOCKED");
    const existing = await startConversation(
      jsonRequest("/api/conversations", { listing_id: listing }),
      ctx(buyer.identity),
    );
    expect(existing.created).toBe(false);
    const flags = await db.withActor(buyer.identity.claims, trace(), async (tx) => ({
      other: await contactBlocked(tx, { listingId: other }),
      existing: await contactBlocked(tx, { listingId: listing }),
    }));
    expect(flags).toEqual({ other: true, existing: false });
  });

  it("DEC95 a only the other party of a shared conversation: NOT_FOUND otherwise, SELF_ACTION for oneself", async () => {
    const { seller, buyer } = await pair();
    const third = await newMember();
    expect((await block(third, seller.id)).code).toBe("NOT_FOUND");
    expect((await block(buyer, randomUUID())).code).toBe("NOT_FOUND");
    expect((await block(buyer, "not-a-uuid")).code).toBe("NOT_FOUND");
    expect((await block(buyer, buyer.id)).code).toBe("SELF_ACTION");
    expect(
      await scalar<string>(
        dbPool(),
        "select count(*)::text from public.block where blocker_id = $1",
        [third.id],
      ),
    ).toBe("0");
  });

  it("a restricted account cannot block or unblock", async () => {
    const { seller, buyer } = await pair();
    await changeMember(buyer.id, SUSPEND);
    try {
      expect((await block(buyer, seller.id)).code).toBe("ACCOUNT_RESTRICTED");
      expect((await unblock(buyer, seller.id)).code).toBe("ACCOUNT_RESTRICTED");
    } finally {
      await changeMember(buyer.id, UNSUSPEND);
    }
  });

  it("DEC95 a repeated block changes nothing and the conversation stays readable", async () => {
    const { seller, buyer, id } = await pair();
    expect((await block(buyer, seller.id)).status).toBe(204);
    expect((await block(buyer, seller.id)).status).toBe(204);
    expect(
      await scalar<string>(
        dbPool(),
        "select count(*)::text from public.block where blocker_id = $1 and blocked_id = $2",
        [buyer.id, seller.id],
      ),
    ).toBe("1");
    const detail = await readConversation(ctx(buyer.identity), id);
    expect(detail.id).toBe(id);
  });
});

describe("API063: unblocking (FR63, TC49)", () => {
  it("TC49 each party lifts only its own block; nothing cancelled comes back", async () => {
    const { seller, buyer, id } = await pair();
    const pending = await offerOutcome(buyer, id);
    expect((await block(buyer, seller.id)).status).toBe(204);
    expect((await block(seller, buyer.id)).status).toBe(204);

    expect((await unblock(buyer, seller.id)).status).toBe(204);
    expect((await send(buyer, id)).code).toBe("BLOCKED");
    expect((await send(seller, id)).code).toBe("BLOCKED");

    expect((await unblock(seller, buyer.id)).status).toBe(204);
    expect((await send(buyer, id)).status).toBe(201);
    expect(await rowOf("offer", (pending.body as Offer).id)).toEqual({
      status: "cancelled",
      cancel_reason: "blocked",
    });
    // Nothing to remove, or a malformed id: 204 all the same.
    expect((await unblock(buyer, seller.id)).status).toBe(204);
    expect((await unblock(buyer, "not-a-uuid")).status).toBe(204);
  });

  it("DEC95 d 30 real changes an hour; a repeated block or an unblock with nothing to remove is not counted", async () => {
    const { seller, buyer } = await pair();
    for (let change = 0; change < 15; change += 1) {
      expect((await block(buyer, seller.id)).status).toBe(204);
      expect((await block(buyer, seller.id)).status).toBe(204);
      expect((await unblock(buyer, seller.id)).status).toBe(204);
      expect((await unblock(buyer, seller.id)).status).toBe(204);
    }
    const limited = await block(buyer, seller.id);
    expect(limited.status).toBe(429);
    expect(limited.code).toBe("RATE_LIMITED");
  });
});

describe("races under the pair lock (TC45, TC49)", () => {
  it("TC45 a block and an acceptance at once: either the offer was accepted first, or it is cancelled and the acceptance refused", async () => {
    for (let round = 0; round < 3; round += 1) {
      const { seller, buyer, id } = await pair();
      const sent = await offerOutcome(buyer, id);
      const offerId = (sent.body as Offer).id;
      const [accepted, blocked] = await Promise.all([
        decide(seller, "offers", offerId, { action: "accept", expected_version: 1 }),
        block(buyer, seller.id),
      ]);
      expect(blocked.status).toBe(204);
      const row = await rowOf("offer", offerId);
      if (accepted.status === 200) {
        expect(row.status).toBe("accepted");
      } else {
        expect(["BLOCKED", "STATE_CONFLICT"]).toContain(accepted.code);
        expect(row).toEqual({ status: "cancelled", cancel_reason: "blocked" });
      }
    }
  });

  it("TC49 a block and a message at once: the message is saved before the block or refused", async () => {
    for (let round = 0; round < 3; round += 1) {
      const { seller, buyer, id } = await pair();
      const [sent, blocked] = await Promise.all([send(buyer, id), block(seller, buyer.id)]);
      expect(blocked.status).toBe(204);
      if (sent.status !== 201) expect(sent.code).toBe("BLOCKED");
      expect((await send(buyer, id)).code).toBe("BLOCKED");
    }
  });
});

describe("API064: the block list (FR63, DEC77)", () => {
  async function asCaller(identity: Identity | null, sql: string, values: unknown[]) {
    return db
      .withActor(
        identity?.claims ?? null,
        trace(),
        async (tx) => (await tx.query(sql, values)).rows,
      )
      .catch((error: unknown) => (error as { code?: string }).code);
  }

  const MINE = "select blocked_id::text from app.my_blocks(null, null, 51)";
  const CONTACT = "select app.contact_blocked($1::uuid, null) as blocked";

  it("API064 lists my blocks newest first, a hidden member by name only", async () => {
    const { seller, buyer } = await pair();
    const second = await newMember("عضو محظور ثان");
    const listing = await fixtureListing(second.id, { title: "إعلان ثان للحظر" });
    await startConversation(
      jsonRequest("/api/conversations", { listing_id: listing }),
      ctx(buyer.identity),
    );
    expect((await block(buyer, seller.id)).status).toBe(204);
    expect((await block(buyer, second.id)).status).toBe(204);
    await changeMember(second.id, HIDE);
    try {
      const page = await readMyBlocks(ctx(buyer.identity), blocksRequest(new URLSearchParams()));
      expect(page.items.map((item) => item.user.id)).toEqual([second.id, seller.id]);
      expect(page.items[0]).toMatchObject({
        available: false,
        user: { avatar: null, college: null },
      });
      expect(page.items[1]?.available).toBe(true);
      const first = await readMyBlocks(
        ctx(buyer.identity),
        blocksRequest(new URLSearchParams({ limit: "1" })),
      );
      expect(first.nextCursor).not.toBeNull();
      const next = await readMyBlocks(
        ctx(buyer.identity),
        blocksRequest(new URLSearchParams({ limit: "1", cursor: first.nextCursor ?? "" })),
      );
      expect(next.items.map((item) => item.user.id)).toEqual([seller.id]);
    } finally {
      await changeMember(second.id, UNHIDE);
    }
  });

  it("DEC77 app.my_blocks(): another member's session reads only its own blocks", async () => {
    const { seller, buyer } = await pair();
    expect((await block(buyer, seller.id)).status).toBe(204);
    expect(await asCaller(buyer.identity, MINE, [])).toEqual([{ blocked_id: seller.id }]);
    // The blocked member never learns of it through the list (DEC95 b).
    expect(await asCaller(seller.identity, MINE, [])).toEqual([]);
    const third = await newMember();
    expect(await asCaller(third.identity, MINE, [])).toEqual([]);
  });

  it("DEC77 app.my_blocks(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, MINE, [])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.contact_blocked(): a third party reads false for another pair's block", async () => {
    const { seller, buyer } = await pair();
    const listing = await fixtureListing(seller.id, { title: "إعلان لطرف ثالث" });
    expect((await block(seller, buyer.id)).status).toBe(204);
    const third = await newMember();
    expect(await asCaller(third.identity, CONTACT, [listing])).toEqual([{ blocked: false }]);
    expect(await asCaller(buyer.identity, CONTACT, [listing])).toEqual([{ blocked: true }]);
  });

  it("DEC77 app.contact_blocked(): a guest reads false", async () => {
    const { seller, buyer } = await pair();
    const listing = await fixtureListing(seller.id, { title: "إعلان لزائر" });
    expect((await block(seller, buyer.id)).status).toBe(204);
    expect(await asCaller(null, CONTACT, [listing])).toEqual([{ blocked: false }]);
  });
});
