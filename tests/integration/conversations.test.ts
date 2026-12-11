// Task 5.1 (plan/task-5.1.md): starting a conversation and the inbox, with the real server code
// (lib/conversations/conversations.ts) and the real database. FR28, FR29, FR30, FR32, FR62, BR29,
// DEC10, DEC11, DEC89, RL06, API051, API052, API053, TC12, part of TC39, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { RL06_PER_DAY, RL06_PER_HOUR } from "@souq/domain";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  inboxRequest,
  readConversation,
  readMyConversations,
  startConversation,
  type ConversationDetail,
  type ConversationPage,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbError, dbPool, rolledBack, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing, type FixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { closeWantedOf, fixtureWanted } from "./_harness/wanted.ts";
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

let seller: Member;
let buyer: Member;
let third: Member;

beforeAll(async () => {
  seller = await newMember("بائع محادثة تجريبي");
  buyer = await newMember("مشتري محادثة تجريبي");
  third = await newMember();
});

afterAll(async () => {
  // The fixtures leave the local market (the conversations stay: nothing deletes them, RET04).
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

const SUSPEND =
  "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1";
const UNSUSPEND =
  "update public.account_control set status = 'active', suspended_until = null where user_id = $1";

function ctx(identity: Identity | null): InboxContext {
  return {
    db,
    supabaseUrl: inject("stack").apiUrl,
    appSecret: TEST_APP_SECRET,
    traceId: trace(),
    identity: () => Promise.resolve(identity),
  };
}

function start(identity: Identity | null, body: unknown): Promise<Outcome> {
  return outcome(async () => {
    const result = await startConversation(jsonRequest("/api/conversations", body), ctx(identity));
    return Response.json(result.conversation, { status: result.created ? 201 : 200 });
  });
}

function detailOf(result: Outcome): ConversationDetail {
  expect([200, 201]).toContain(result.status);
  return result.body as ConversationDetail;
}

function read(identity: Identity | null, id: string): Promise<Outcome> {
  return outcome(async () => Response.json(await readConversation(ctx(identity), id)));
}

// async: inboxRequest throws BAD_REQUEST before the read, and the tests expect a rejection.
async function inbox(
  identity: Identity | null,
  query: Record<string, string> = {},
): Promise<ConversationPage> {
  return readMyConversations(ctx(identity), inboxRequest(new URLSearchParams(query)));
}

function listing(sellerId: string, overrides: Partial<FixtureListing> = {}): Promise<string> {
  return fixtureListing(sellerId, {
    title: "إعلان محادثة تجريبي",
    priceMinor: 35000,
    negotiable: true,
    publicImages: true,
    ...overrides,
  });
}

async function conversationRows(contextColumn: "listing_id" | "wanted_id", id: string) {
  const result = await dbPool().query<{ id: string; buyer_id: string; seller_id: string }>(
    `select id, buyer_id, seller_id from public.conversation where ${contextColumn} = $1`,
    [id],
  );
  return result.rows;
}

function rl06Key(userId: string): string {
  return `sha256(convert_to('${userId}'::text, 'UTF8'))`;
}

async function rl06Count(userId: string, scope: "RL06:hour" | "RL06:day"): Promise<number> {
  const count = await scalar<number | null>(
    dbPool(),
    `select coalesce(sum(count), 0)::int from app.rate_limit_bucket
      where scope = $1 and key_hash = ${rl06Key(userId)}`,
    [scope],
  );
  return count ?? 0;
}

async function fillRl06(userId: string, scope: "RL06:hour" | "RL06:day", count: number) {
  const window = scope === "RL06:hour" ? "1 hour" : "1 day";
  await dbPool().query(
    `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
     values ($1, ${rl06Key(userId)}, app.rate_limit_window_start($2::interval), $3,
             app.rate_limit_window_start($2::interval) + $2::interval)
     on conflict (scope, key_hash, window_start) do update set count = excluded.count`,
    [scope, window, count],
  );
}

describe("API051 starting a conversation (FR29, BR29, DEC10)", () => {
  it("TC12 both parties read the conversation; a third party gets 404 and never sees it", async () => {
    const id = await listing(seller.id);
    const started = await start(buyer.identity, { listing_id: id });
    expect(started.status).toBe(201);
    const conversation = detailOf(started);
    expect(conversation).toMatchObject({
      role: "buyer",
      context: { type: "listing", id, title: "إعلان محادثة تجريبي", status: "active" },
      other_party: { id: seller.id, display_name: "بائع محادثة تجريبي", student_badge: false },
      other_party_available: true,
      last_seq: 0,
      my_last_read_seq: 0,
    });
    expect(conversation.context.thumbnail?.w150).toContain("/storage/v1/object/public/");

    const asSeller = detailOf(await read(seller.identity, conversation.id));
    expect(asSeller.role).toBe("seller");
    expect(asSeller.other_party.id).toBe(buyer.id);

    expect(await read(third.identity, conversation.id)).toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });
    expect(await read(third.identity, randomUUID())).toMatchObject({ code: "NOT_FOUND" });
    expect(await read(third.identity, "not-a-uuid")).toMatchObject({ code: "NOT_FOUND" });
    expect((await inbox(third.identity)).items.map((item) => item.id)).not.toContain(
      conversation.id,
    );
  });

  it("TC12 a guest is UNAUTHENTICATED for every conversation route", async () => {
    const id = await listing(seller.id);
    expect(await start(null, { listing_id: id })).toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
    });
    await expect(inbox(null)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await read(null, randomUUID())).toMatchObject({ status: 401 });
  });

  it("DEC10 FR29 a repeated start returns the same conversation", async () => {
    const id = await listing(seller.id);
    const first = detailOf(await start(buyer.identity, { listing_id: id }));
    const again = await start(buyer.identity, { listing_id: id });
    expect(again.status).toBe(200);
    expect(detailOf(again).id).toBe(first.id);
    expect(await conversationRows("listing_id", id)).toHaveLength(1);
  });

  it("DEC10 FR29 ten concurrent starts make one conversation and one 201", async () => {
    const id = await listing(seller.id);
    const racer = await newMember();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => start(racer.identity, { listing_id: id })),
    );
    expect(results.filter((result) => result.status === 201)).toHaveLength(1);
    expect(results.filter((result) => result.status === 200)).toHaveLength(9);
    expect(new Set(results.map((result) => detailOf(result).id)).size).toBe(1);
    expect(await conversationRows("listing_id", id)).toHaveLength(1);
    expect(await rl06Count(racer.id, "RL06:hour")).toBe(1);
  });

  it("BR29 the roles come from the server: a wanted request's buyer is its requester", async () => {
    const requester = await newMember("صاحب طلب تجريبي");
    const wanted = await fixtureWanted(requester.id, { budgetMinor: 20000 });
    const started = detailOf(await start(seller.identity, { wanted_id: wanted }));
    expect(started).toMatchObject({
      role: "seller",
      context: { type: "wanted", id: wanted, budget_minor: 20000, status: "active" },
      other_party: { id: requester.id },
    });
    expect(await conversationRows("wanted_id", wanted)).toEqual([
      { id: started.id, buyer_id: requester.id, seller_id: seller.id },
    ]);
    const asRequester = detailOf(await read(requester.identity, started.id));
    expect(asRequester.role).toBe("buyer");
    // FR33: the contextual buyer offers, with a positive stated budget.
    expect(asRequester.capabilities).toMatchObject({ can_offer: true, can_create_deal: false });
    expect(started.capabilities).toMatchObject({
      can_offer: false,
      can_create_deal: true,
      disabled_reasons: { offer: "not_buyer" },
    });
  });

  it("BR29 a client-sent party, role or second context is refused and changes nothing", async () => {
    const id = await listing(seller.id);
    const wanted = await fixtureWanted(seller.id);
    expect(await start(buyer.identity, { listing_id: id, buyer_id: third.id })).toMatchObject({
      status: 400,
      code: "BAD_REQUEST",
    });
    expect(await start(buyer.identity, { listing_id: id, role: "seller" })).toMatchObject({
      status: 400,
    });
    expect(await start(buyer.identity, { listing_id: id, wanted_id: wanted })).toMatchObject({
      status: 400,
      code: "BAD_REQUEST",
    });
    expect(await start(buyer.identity, {})).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      fieldErrors: [{ field: "listing_id", code: "required" }],
    });
    expect(await start(buyer.identity, { listing_id: "abc" })).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
    });
    expect(await conversationRows("listing_id", id)).toEqual([]);
  });

  it("BR29 SELF_ACTION: a member never starts a conversation with themselves", async () => {
    const id = await listing(seller.id);
    const wanted = await fixtureWanted(buyer.id);
    expect(await start(seller.identity, { listing_id: id })).toMatchObject({
      status: 422,
      code: "SELF_ACTION",
    });
    expect(await start(buyer.identity, { wanted_id: wanted })).toMatchObject({
      code: "SELF_ACTION",
    });
  });

  it("UC04 a context the public may not see is the same NOT_FOUND", async () => {
    const hidden = await listing(seller.id, { hidden: true });
    const archived = await listing(seller.id, { status: "archived" });
    const hiddenWanted = await fixtureWanted(seller.id, { hidden: true });
    for (const body of [
      { listing_id: hidden },
      { listing_id: archived },
      { listing_id: randomUUID() },
      { wanted_id: hiddenWanted },
      { wanted_id: randomUUID() },
    ]) {
      expect(await start(buyer.identity, body)).toMatchObject({ status: 404, code: "NOT_FOUND" });
    }

    const restricted = await newMember();
    const ofRestricted = await listing(restricted.id);
    await changeMember(restricted.id, SUSPEND);
    try {
      expect(await start(buyer.identity, { listing_id: ofRestricted })).toMatchObject({
        code: "NOT_FOUND",
      });
    } finally {
      await changeMember(restricted.id, UNSUSPEND);
    }
  });

  it("DEC11 CONTEXT_CLOSED: a sold listing and a request past its end (DEC87)", async () => {
    const sold = await listing(seller.id, { status: "sold" });
    const expired = await fixtureWanted(seller.id, { ageDays: 61, expiresAfterDays: 60 });
    const found = await fixtureWanted(seller.id, { status: "found" });
    for (const body of [{ listing_id: sold }, { wanted_id: expired }, { wanted_id: found }]) {
      expect(await start(buyer.identity, body)).toMatchObject({
        status: 422,
        code: "CONTEXT_CLOSED",
      });
    }
  });

  it("FR29 an existing conversation on a context closed since is returned (200), not counted", async () => {
    const member = await newMember();
    const id = await listing(seller.id);
    const first = detailOf(await start(member.identity, { listing_id: id }));
    await dbPool().query(
      "update public.listing set status = 'sold', sold_at = now() where id = $1",
      [id],
    );
    const before = await rl06Count(member.id, "RL06:hour");
    const again = await start(member.identity, { listing_id: id });
    expect(again.status).toBe(200);
    expect(detailOf(again)).toMatchObject({ id: first.id, context: { status: "sold" } });
    expect(await rl06Count(member.id, "RL06:hour")).toBe(before);
  });

  it("FR04 a restricted member cannot start a conversation", async () => {
    const member = await newMember();
    const id = await listing(seller.id);
    await changeMember(member.id, SUSPEND);
    try {
      expect(await start(member.identity, { listing_id: id })).toMatchObject({
        status: 403,
        code: "ACCOUNT_RESTRICTED",
      });
    } finally {
      await changeMember(member.id, UNSUSPEND);
    }
  });
});

describe("RL06 new conversations (DEC89)", () => {
  it("RL06 the limits are the domain's (20 an hour, 50 a day)", () => {
    expect([RL06_PER_HOUR, RL06_PER_DAY]).toEqual([20, 50]);
  });

  it("RL06 an existing conversation is not counted", async () => {
    const member = await newMember();
    const old = await listing(seller.id);
    const existing = detailOf(await start(member.identity, { listing_id: old }));
    expect(await rl06Count(member.id, "RL06:hour")).toBe(1);

    await fillRl06(member.id, "RL06:hour", RL06_PER_HOUR);
    const next = await listing(seller.id);
    const refused = await start(member.identity, { listing_id: next });
    expect(refused).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(refused.retryAfter).toBeGreaterThan(0);
    expect(await conversationRows("listing_id", next)).toEqual([]);

    const again = await start(member.identity, { listing_id: old });
    expect(again.status).toBe(200);
    expect(detailOf(again).id).toBe(existing.id);
    expect(await rl06Count(member.id, "RL06:hour")).toBe(RL06_PER_HOUR);
  });

  it("RL06 every new conversation counts, with the same member on another context too", async () => {
    const member = await newMember();
    await start(member.identity, { listing_id: await listing(seller.id) });
    await start(member.identity, { listing_id: await listing(seller.id) });
    expect(await rl06Count(member.id, "RL06:hour")).toBe(2);
    expect(await rl06Count(member.id, "RL06:day")).toBe(2);
    await fillRl06(member.id, "RL06:day", RL06_PER_DAY);
    expect(await start(member.identity, { listing_id: await listing(seller.id) })).toMatchObject({
      code: "RATE_LIMITED",
    });
  });
});

describe("BR29 the database constraints", () => {
  async function insertConversation(
    client: pg.ClientBase,
    columns: { listing?: string | null; wanted?: string | null; buyer: string; seller: string },
  ): Promise<string> {
    const result = await client.query<{ id: string }>(
      `insert into public.conversation (listing_id, wanted_id, buyer_id, seller_id, context_snapshot)
       values ($1, $2, $3, $4, '{"title": "x"}') returning id`,
      [columns.listing ?? null, columns.wanted ?? null, columns.buyer, columns.seller],
    );
    return result.rows[0]?.id ?? "";
  }

  it("BR29 one context exactly, two different parties and one row per pair", async () => {
    const id = await listing(seller.id);
    const wanted = await fixtureWanted(seller.id);
    await rolledBack(async (client) => {
      const insert = `insert into public.conversation (listing_id, wanted_id, buyer_id, seller_id, context_snapshot)
                      values ($1, $2, $3, $4, '{"title": "x"}')`;
      expect((await dbError(client, insert, [id, wanted, buyer.id, seller.id])).constraint).toBe(
        "conversation_one_context",
      );
      expect((await dbError(client, insert, [null, null, buyer.id, seller.id])).constraint).toBe(
        "conversation_one_context",
      );
      expect((await dbError(client, insert, [id, null, seller.id, seller.id])).constraint).toBe(
        "conversation_two_parties",
      );
      await client.query(insert, [id, null, buyer.id, seller.id]);
      expect((await dbError(client, insert, [id, null, buyer.id, seller.id])).constraint).toBe(
        "conversation_listing_pair",
      );
      await client.query(insert, [null, wanted, seller.id, buyer.id]);
      expect((await dbError(client, insert, [null, wanted, seller.id, buyer.id])).constraint).toBe(
        "conversation_wanted_pair",
      );
    });
  });

  it("BR29 a conversation without its two member rows fails at commit", async () => {
    const id = await listing(seller.id);
    await rolledBack(async (client) => {
      await insertConversation(client, { listing: id, buyer: buyer.id, seller: seller.id });
      const error = await dbError(client, "set constraints all immediate");
      expect(error.code).toBe("23514");
    });
    await rolledBack(async (client) => {
      const conversation = await insertConversation(client, {
        listing: id,
        buyer: buyer.id,
        seller: seller.id,
      });
      await client.query(
        "insert into public.conversation_member (conversation_id, user_id) values ($1, $2), ($1, $3)",
        [conversation, buyer.id, third.id],
      );
      expect((await dbError(client, "set constraints all immediate")).code).toBe("23514");
    });
  });

  it("FR28 the context and the parties never change", async () => {
    const id = await listing(seller.id);
    const conversation = detailOf(await start(buyer.identity, { listing_id: id }));
    const other = await listing(seller.id);
    await rolledBack(async (client) => {
      for (const set of [
        `listing_id = '${other}'`,
        `buyer_id = '${third.id}'`,
        `context_snapshot = '{"title": "y"}'`,
      ]) {
        const error = await dbError(client, `update public.conversation set ${set} where id = $1`, [
          conversation.id,
        ]);
        expect(error.code).toBe("23514");
      }
      await client.query("update public.conversation set last_seq = 1 where id = $1", [
        conversation.id,
      ]);
    });
  });
});

describe("API053 the conversation (FR28, FR32, DEC11, DEC89)", () => {
  it("DEC11 the snapshot stays and the status is today's", async () => {
    const member = await newMember();
    const id = await listing(seller.id, { title: "عنوان اللقطة الأولى" });
    const started = detailOf(await start(member.identity, { listing_id: id }));
    expect(started.capabilities).toMatchObject({
      can_message: true,
      can_offer: true,
      can_create_deal: false,
      disabled_reasons: { deal: "not_seller" },
    });
    await dbPool().query(
      "update public.listing set title = 'عنوان جديد بعد البدء', status = 'sold', sold_at = now() where id = $1",
      [id],
    );
    const later = detailOf(await read(member.identity, started.id));
    expect(later.context).toMatchObject({
      title: "عنوان اللقطة الأولى",
      price_minor: 35000,
      is_negotiable: true,
      status: "sold",
      available: true,
    });
    // DEC11: a closed context keeps the text open and stops offers.
    expect(later.capabilities).toEqual({
      can_message: true,
      can_offer: false,
      can_create_deal: false,
      disabled_reasons: { offer: "context_closed", deal: "not_seller" },
    });
  });

  it("DEC11 a context hidden since is unavailable, and its thumbnail goes", async () => {
    const member = await newMember();
    const id = await listing(seller.id);
    const started = detailOf(await start(member.identity, { listing_id: id }));
    await dbPool().query(
      `update public.media_derivative set deleted_at = now()
        where visibility = 'public' and media_id = (
          select media_id from public.listing_image where listing_id = $1 and position = 1)`,
      [id],
    );
    await dbPool().query("update public.listing set moderation_hidden_at = now() where id = $1", [
      id,
    ]);
    const later = detailOf(await read(member.identity, started.id));
    expect(later.context).toMatchObject({ available: false, thumbnail: null });
    expect(later.capabilities.disabled_reasons.offer).toBe("context_closed");
  });

  it("DEC89 a hidden other party keeps the name only, and messages are party_unavailable", async () => {
    const member = await newMember();
    const other = await newMember("بائع سيوقف تجريبي");
    const id = await listing(other.id);
    const started = detailOf(await start(member.identity, { listing_id: id }));
    await changeMember(other.id, SUSPEND);
    try {
      const later = detailOf(await read(member.identity, started.id));
      expect(later).toMatchObject({
        other_party: {
          id: other.id,
          display_name: "بائع سيوقف تجريبي",
          avatar: null,
          college: null,
        },
        other_party_available: false,
      });
      expect(later.capabilities).toMatchObject({
        can_message: false,
        can_offer: false,
        can_create_deal: false,
        disabled_reasons: {
          message: "party_unavailable",
          offer: "party_unavailable",
        },
      });
      const listed = (await inbox(member.identity)).items.find((item) => item.id === started.id);
      expect(listed).toMatchObject({ other_party_available: false, other_party: { avatar: null } });
    } finally {
      await changeMember(other.id, UNSUSPEND);
    }
  });
});

describe("API052 the inbox (FR30, DEC89)", () => {
  it("DEC89 a conversation without a message is in the inbox of the party who started it only", async () => {
    const member = await newMember();
    const other = await newMember();
    const id = await listing(other.id);
    const started = detailOf(await start(member.identity, { listing_id: id }));
    expect((await inbox(member.identity)).items.map((item) => item.id)).toEqual([started.id]);
    const before = await inbox(other.identity);
    expect(before.items).toEqual([]);
    expect(before.conversationCount).toBe(0);
    // API053 works for both parties in every case.
    expect((await read(other.identity, started.id)).status).toBe(200);

    // Task 5.2's first message raises last_seq: from then on both inboxes list it.
    await dbPool().query("update public.conversation set last_seq = 1 where id = $1", [started.id]);
    const after = await inbox(other.identity);
    expect(after.items.map((item) => item.id)).toEqual([started.id]);
    expect(after.conversationCount).toBe(1);
  });

  it("TC39 the counts are separate: conversations, and incoming unread messages (0 without messages)", async () => {
    const member = await newMember();
    for (let i = 0; i < 3; i += 1) {
      await start(member.identity, { listing_id: await listing(seller.id) });
    }
    const page = await inbox(member.identity, { limit: "2" });
    expect(page.items).toHaveLength(2);
    expect(page.conversationCount).toBe(3);
    expect(page.unreadIncomingTotal).toBe(0);
    expect(page.items.every((item) => item.unread_count === 0)).toBe(true);
    expect(page.items.every((item) => item.last_message_preview === null)).toBe(true);
  });

  it("NFR14 the inbox pages by latest activity with a signed cursor bound to q", async () => {
    const member = await newMember();
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      ids.push(detailOf(await start(member.identity, { listing_id: await listing(seller.id) })).id);
    }
    // The latest activity first: move the first one to now.
    await dbPool().query(
      "update public.conversation set last_activity_at = now() + interval '1 minute' where id = $1",
      [ids[0]],
    );
    const first = await inbox(member.identity, { limit: "2" });
    expect(first.items.map((item) => item.id)).toEqual([ids[0], ids[2]]);
    expect(first.nextCursor).not.toBeNull();
    const second = await inbox(member.identity, { limit: "2", cursor: first.nextCursor ?? "" });
    expect(second.items.map((item) => item.id)).toEqual([ids[1]]);
    expect(second.nextCursor).toBeNull();
    await expect(
      inbox(member.identity, { limit: "2", cursor: first.nextCursor ?? "", q: "أي" }),
    ).rejects.toMatchObject({ code: "INVALID_CURSOR" });
  });

  it("FR30 q matches the context title and the other party's name, never the messages", async () => {
    const member = await newMember();
    const named = await newMember("سلمى الاختبارية");
    await start(member.identity, {
      listing_id: await listing(seller.id, { title: "دراجة هوائية للبيع" }),
    });
    const byName = detailOf(await start(member.identity, { listing_id: await listing(named.id) }));
    const titles = async (q: string) =>
      (await inbox(member.identity, { q })).items.map((item) => item.context.title);
    expect(await titles("دراجه")).toEqual(["دراجة هوائية للبيع"]);
    expect((await inbox(member.identity, { q: "سلمى" })).items.map((item) => item.id)).toEqual([
      byName.id,
    ]);
    expect(await titles("غير موجود أبداً")).toEqual([]);
    await expect(inbox(member.identity, { q: "ا".repeat(401) })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("DEC104 other_id keeps the conversations with one member, pages with its own cursor, and a third party reads none of them", async () => {
    const member = await newMember();
    const named = await newMember("سامي الاختباري");
    const withSeller = [
      detailOf(await start(member.identity, { listing_id: await listing(seller.id) })).id,
      detailOf(await start(member.identity, { listing_id: await listing(seller.id) })).id,
    ];
    const withNamed = detailOf(
      await start(member.identity, { listing_id: await listing(named.id) }),
    );

    const sellers = await inbox(member.identity, { other_id: seller.id });
    expect(sellers.items.map((item) => item.id).sort()).toEqual([...withSeller].sort());
    expect(sellers.items.every((item) => item.other_party.id === seller.id)).toBe(true);
    // The counts stay the whole inbox's.
    expect(sellers.conversationCount).toBe(3);
    expect(
      (await inbox(member.identity, { other_id: named.id.toUpperCase() })).items.map(
        (item) => item.id,
      ),
    ).toEqual([withNamed.id]);

    // Pages: the cursor is bound to other_id.
    const first = await inbox(member.identity, { other_id: seller.id, limit: "1" });
    expect(first.items).toHaveLength(1);
    const second = await inbox(member.identity, {
      other_id: seller.id,
      limit: "1",
      cursor: first.nextCursor ?? "",
    });
    expect([...first.items, ...second.items].map((item) => item.id).sort()).toEqual(
      [...withSeller].sort(),
    );
    await expect(
      inbox(member.identity, { limit: "1", cursor: first.nextCursor ?? "" }),
    ).rejects.toMatchObject({ code: "INVALID_CURSOR" });

    // No shared conversation, or an unknown id: an empty page. A malformed id: BAD_REQUEST.
    const stranger = await newMember();
    expect((await inbox(member.identity, { other_id: stranger.id })).items).toEqual([]);
    expect((await inbox(stranger.identity, { other_id: seller.id })).items).toEqual([]);
    expect((await inbox(stranger.identity, { other_id: member.id })).items).toEqual([]);
    await expect(inbox(member.identity, { other_id: "not-an-id" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("API052 the inbox indexes serve each party's list (EXPLAIN, sequential scans off)", async () => {
    await rolledBack(async (client) => {
      await client.query("set local enable_seqscan = off");
      const plan = async (column: string) => {
        const result = await client.query<{ "QUERY PLAN": unknown }>(
          `explain (format json) select id from public.conversation where ${column} = $1
            order by last_activity_at desc, id desc limit 20`,
          [buyer.id],
        );
        return JSON.stringify(result.rows[0]?.["QUERY PLAN"]);
      };
      expect(await plan("buyer_id")).toContain("conversation_buyer_inbox");
      expect(await plan("seller_id")).toContain("conversation_seller_inbox");
    });
  });
});

describe("DEC77 the conversation reads", () => {
  async function asCaller(identity: Identity | null, sql: string, values: unknown[]) {
    return db
      .withActor(
        identity?.claims ?? null,
        trace(),
        async (tx) => (await tx.query(sql, values)).rows,
      )
      .catch((error: unknown) => (error as { code?: string }).code);
  }

  const MINE = "select conversation_id from app.my_conversations(null, null, null, 51)";
  const COUNTS = "select conversation_count from app.my_conversation_counts()";
  const DETAIL = "select conversation_id from app.conversation_detail($1)";

  it("DEC77 app.my_conversations(): another member's session reads only its own conversations", async () => {
    const owner = await newMember();
    const outsider = await newMember();
    const started = detailOf(await start(owner.identity, { listing_id: await listing(seller.id) }));
    expect(await asCaller(owner.identity, MINE, [])).toEqual([{ conversation_id: started.id }]);
    expect(await asCaller(outsider.identity, MINE, [])).toEqual([]);
  });

  it("DEC77 app.my_conversations(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, MINE, [])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.my_conversation_counts(): another member's session counts only its own", async () => {
    const owner = await newMember();
    const outsider = await newMember();
    await start(owner.identity, { listing_id: await listing(seller.id) });
    expect(await asCaller(owner.identity, COUNTS, [])).toEqual([{ conversation_count: 1 }]);
    expect(await asCaller(outsider.identity, COUNTS, [])).toEqual([{ conversation_count: 0 }]);
  });

  it("DEC77 app.my_conversation_counts(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, COUNTS, [])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.conversation_detail(): a third party reads no row of another pair's conversation", async () => {
    const owner = await newMember();
    const outsider = await newMember();
    const started = detailOf(await start(owner.identity, { listing_id: await listing(seller.id) }));
    expect(await asCaller(owner.identity, DETAIL, [started.id])).toEqual([
      { conversation_id: started.id },
    ]);
    expect(await asCaller(seller.identity, DETAIL, [started.id])).toEqual([
      { conversation_id: started.id },
    ]);
    expect(await asCaller(outsider.identity, DETAIL, [started.id])).toEqual([]);
  });

  it("DEC77 app.conversation_detail(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, DETAIL, [randomUUID()])).toBe("UNAUTHENTICATED");
  });
});
