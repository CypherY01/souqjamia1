// Task 5.2 (plan/task-5.2.md): messages and the read cursor, with the real server code
// (lib/conversations/messages.ts) and the real database. FR31, FR41, FR64, BR31, BR32, DEC13,
// DEC14, DEC89, DEC90, RL07, API052, API054, API055, API056, TC12, TC13, TC25, TC39, TC40, TC65,
// DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import {
  MESSAGE_BODY_MAX,
  RL07_CONVERSATION_PER_MINUTE,
  RL07_MEMBER_PER_DAY,
  RL07_MEMBER_PER_MINUTE,
} from "@souq/domain";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  inboxRequest,
  readMyConversations,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  markRead,
  messagesRequest,
  readMessages,
  sendMessage,
  type MessagePage,
  type MessageSaved,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import {
  acknowledgeCurrentPolicies,
  changeMember,
  webDb,
  withdrawAcknowledgments,
} from "./_harness/web.ts";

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
  seller = await newMember("بائع رسائل تجريبي");
  buyer = await newMember("مشتري رسائل تجريبي");
  third = await newMember();
});

afterAll(async () => {
  // The fixtures leave the local market (conversations and messages stay: RET04).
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

// RL07's per-conversation minute is 10, and the buyer starts many conversations (RL06, 20 an
// hour): each test starts from empty RL06 and RL07 buckets (the files run one at a time).
beforeEach(async () => {
  await dbPool().query(
    "delete from app.rate_limit_bucket where scope like 'RL07:%' or scope like 'RL06:%'",
  );
});

const SUSPEND =
  "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1";
const UNSUSPEND =
  "update public.account_control set status = 'active', suspended_until = null where user_id = $1";
const REQUEST_DELETION =
  "update public.account_control set deletion_requested_at = now() where user_id = $1";
const CANCEL_DELETION =
  "update public.account_control set deletion_requested_at = null where user_id = $1";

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

async function conversation(starter: Member = buyer, owner: Member = seller): Promise<string> {
  const listing = await fixtureListing(owner.id, {
    title: "إعلان رسائل تجريبي",
    priceMinor: 35000,
    negotiable: true,
  });
  const result = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(starter.identity),
  );
  return result.conversation.id;
}

function send(
  identity: Identity | null,
  id: string,
  body: Record<string, unknown>,
): Promise<Outcome> {
  return outcome(async () => {
    const result = await sendMessage(
      jsonRequest(`/api/conversations/${id}/messages`, body),
      ctx(identity),
      id,
    );
    return Response.json(result.message, { status: result.created ? 201 : 200 });
  });
}

async function say(member: Member, id: string, body: string): Promise<MessageSaved> {
  const result = await send(member.identity, id, { client_message_id: randomUUID(), body });
  expect(result.status, JSON.stringify(result)).toBe(201);
  return result.body as MessageSaved;
}

function read(
  identity: Identity | null,
  id: string,
  query: Record<string, string> = {},
): Promise<Outcome> {
  return outcome(async () => {
    const page = await readMessages(ctx(identity), id, messagesRequest(new URLSearchParams(query)));
    return Response.json(page);
  });
}

function pageOf(result: Outcome): MessagePage {
  expect(result.status, JSON.stringify(result)).toBe(200);
  return result.body as MessagePage;
}

function mark(identity: Identity | null, id: string, body: Record<string, unknown>) {
  return outcome(async () =>
    Response.json(
      await markRead(jsonRequest(`/api/conversations/${id}/read`, body), ctx(identity), id),
    ),
  );
}

async function inboxRow(member: Member, id: string) {
  const page = await readMyConversations(ctx(member.identity), inboxRequest(new URLSearchParams()));
  return { row: page.items.find((item) => item.id === id), page };
}

async function messageCount(id: string): Promise<number> {
  return scalar<number>(
    dbPool(),
    "select count(*)::int from public.message where conversation_id = $1",
    [id],
  );
}

async function rl07(scope: string, key: string): Promise<number> {
  return scalar<number>(
    dbPool(),
    `select coalesce(sum(count), 0)::int from app.rate_limit_bucket
      where scope = $1 and key_hash = sha256(convert_to($2::text, 'UTF8'))`,
    [scope, key],
  );
}

async function fillRl07(scope: string, key: string, window: string, count: number) {
  await dbPool().query(
    `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
     values ($1, sha256(convert_to($2::text, 'UTF8')), app.rate_limit_window_start($3::interval), $4,
             app.rate_limit_window_start($3::interval) + $3::interval)
     on conflict (scope, key_hash, window_start) do update set count = excluded.count`,
    [scope, key, window, count],
  );
}

describe("API055 sending a message (FR31, DEC14, DEC90)", () => {
  it("FR31 a party sends text; the sequence starts at 1 and the conversation's activity moves", async () => {
    const id = await conversation();
    const before = await scalar<Date>(
      dbPool(),
      "select last_activity_at from public.conversation where id = $1",
      [id],
    );
    const first = await say(buyer, id, "  مرحباً، هل الكتاب متاح؟  ");
    expect(first).toMatchObject({ message_seq: 1, status: "saved" });
    const second = await say(seller, id, "نعم\r\nمتاح");
    expect(second.message_seq).toBe(2);
    const page = pageOf(await read(buyer.identity, id));
    expect(page.items.map((m) => [m.message_seq, m.body, m.type])).toEqual([
      [1, "مرحباً، هل الكتاب متاح؟", "text"],
      [2, "نعم\nمتاح", "text"],
    ]);
    expect(page.lastSeq).toBe(2);
    const after = await scalar<Date>(
      dbPool(),
      "select last_activity_at from public.conversation where id = $1",
      [id],
    );
    expect(after.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });

  it("TC13 a retry with the same client_message_id returns the saved message, once, uncounted", async () => {
    const id = await conversation();
    const clientId = randomUUID();
    const first = await send(buyer.identity, id, { client_message_id: clientId, body: "سؤال" });
    expect(first.status).toBe(201);
    const counted = await rl07("RL07:member_minute", buyer.id);
    const again = await send(buyer.identity, id, { client_message_id: clientId, body: "سؤال" });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(await messageCount(id)).toBe(1);
    expect(await rl07("RL07:member_minute", buyer.id)).toBe(counted);
  });

  it("BR32 the same client_message_id with another text is IDEMPOTENCY_CONFLICT", async () => {
    const id = await conversation();
    const clientId = randomUUID();
    await send(buyer.identity, id, { client_message_id: clientId, body: "الأول" });
    expect(
      await send(buyer.identity, id, { client_message_id: clientId, body: "الثاني" }),
    ).toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
    expect(await messageCount(id)).toBe(1);
  });

  it("DEC14 each party has its own client ids: the same id from the other party is a new message", async () => {
    const id = await conversation();
    const clientId = randomUUID();
    await send(buyer.identity, id, { client_message_id: clientId, body: "نص" });
    expect(
      (await send(seller.identity, id, { client_message_id: clientId, body: "نص" })).status,
    ).toBe(201);
    expect(await messageCount(id)).toBe(2);
  });

  it("chapter 08 the text is 1-2000 code points after NFC and trim, without control characters", async () => {
    const id = await conversation();
    const cases: [unknown, string][] = [
      ["   \n  ", "required"],
      ["x".repeat(MESSAGE_BODY_MAX + 1), "too_big"],
      [`نص${String.fromCodePoint(0x202e)}`, "invalid_format"],
      [`نص${String.fromCodePoint(0x07)}`, "invalid_format"],
    ];
    for (const [body, code] of cases) {
      expect(
        await send(buyer.identity, id, { client_message_id: randomUUID(), body }),
      ).toMatchObject({
        status: 422,
        code: "VALIDATION_FAILED",
        fieldErrors: [{ field: "body", code }],
      });
    }
    expect(
      (await send(buyer.identity, id, { client_message_id: randomUUID() })).fieldErrors,
    ).toEqual([{ field: "body", code: "required" }]);
    const max = await send(buyer.identity, id, {
      client_message_id: randomUUID(),
      body: "ب".repeat(MESSAGE_BODY_MAX),
    });
    expect(max.status).toBe(201);
    expect(await messageCount(id)).toBe(1);
  });

  it("chapter 08 the database refuses the same text rules when the server is bypassed", async () => {
    const id = await conversation();
    const insert = (body: string) =>
      dbPool()
        .query(
          `insert into public.message (conversation_id, message_seq, sender_id, type, body, client_message_id)
           values ($1, 99, $2, 'text', $3, gen_random_uuid())`,
          [id, buyer.id, body],
        )
        .then(
          () => "inserted",
          (error: unknown) => (error as { code?: string }).code,
        );
    expect(await insert(" مسافة")).toBe("23514");
    expect(await insert("x".repeat(2001))).toBe("23514");
    expect(await insert("سطر\r\nآخر")).toBe("23514");
  });

  it("DEC91 an unknown image in media_ids is MEDIA_INVALID, an empty list is a text message", async () => {
    const id = await conversation();
    expect(
      await send(buyer.identity, id, {
        client_message_id: randomUUID(),
        body: "صورة",
        media_ids: [randomUUID()],
      }),
    ).toMatchObject({
      status: 422,
      code: "MEDIA_INVALID",
      fieldErrors: [{ field: "media_ids.0", code: "invalid" }],
    });
    expect(
      (
        await send(buyer.identity, id, {
          client_message_id: randomUUID(),
          body: "نص",
          media_ids: [],
        })
      ).status,
    ).toBe(201);
  });

  it("TC65 sender_id, type and message_seq in the body are BAD_REQUEST", async () => {
    const id = await conversation();
    for (const extra of [{ sender_id: seller.id }, { type: "system" }, { message_seq: 7 }]) {
      expect(
        await send(buyer.identity, id, { client_message_id: randomUUID(), body: "نص", ...extra }),
      ).toMatchObject({ status: 400, code: "BAD_REQUEST" });
    }
    expect(await messageCount(id)).toBe(0);
  });

  it("DEC11 a sold listing's conversation still takes messages", async () => {
    const id = await conversation();
    await dbPool().query(
      `update public.listing set status = 'sold', sold_at = now()
        where id = (select listing_id from public.conversation where id = $1)`,
      [id],
    );
    expect((await say(buyer, id, "هل ما زال متاحاً؟")).message_seq).toBe(1);
  });

  it("DEC90 a hidden other party is FORBIDDEN; once visible again the message goes", async () => {
    const owner = await newMember();
    const id = await conversation(buyer, owner);
    for (const [hide, show] of [
      [SUSPEND, UNSUSPEND],
      [REQUEST_DELETION, CANCEL_DELETION],
    ] as const) {
      await changeMember(owner.id, hide);
      try {
        expect(
          await send(buyer.identity, id, { client_message_id: randomUUID(), body: "مرحباً" }),
        ).toMatchObject({ status: 403, code: "FORBIDDEN" });
      } finally {
        await changeMember(owner.id, show);
      }
    }
    expect(await messageCount(id)).toBe(0);
    expect((await say(buyer, id, "مرحباً")).message_seq).toBe(1);
  });

  it("FR04 a suspended sender is ACCOUNT_RESTRICTED and nothing is saved or counted", async () => {
    const member = await newMember();
    const id = await conversation(member);
    await changeMember(member.id, SUSPEND);
    try {
      expect(
        await send(member.identity, id, { client_message_id: randomUUID(), body: "نص" }),
      ).toMatchObject({ status: 403, code: "ACCOUNT_RESTRICTED" });
    } finally {
      await changeMember(member.id, UNSUSPEND);
    }
    expect(await messageCount(id)).toBe(0);
    expect(await rl07("RL07:member_minute", member.id)).toBe(0);
  });

  it("TC25 a member who has not acknowledged the current terms cannot send", async () => {
    const member = await newMember();
    const id = await conversation(member);
    await withdrawAcknowledgments(member.id);
    try {
      expect(
        await send(member.identity, id, { client_message_id: randomUUID(), body: "نص" }),
      ).toMatchObject({ status: 403, code: "TERMS_NOT_ACKNOWLEDGED" });
    } finally {
      await acknowledgeCurrentPolicies(member.id);
    }
    expect(await messageCount(id)).toBe(0);
  });
});

describe("TC12 only the two parties (API054, API055, API056)", () => {
  it("TC12 a third party gets 404 for every message route; an unknown or malformed id too", async () => {
    const id = await conversation();
    await say(buyer, id, "خاص");
    for (const target of [id, randomUUID(), "not-a-uuid"]) {
      expect(await read(third.identity, target)).toMatchObject({ status: 404, code: "NOT_FOUND" });
      expect(
        await send(third.identity, target, { client_message_id: randomUUID(), body: "نص" }),
      ).toMatchObject({ status: 404, code: "NOT_FOUND" });
      expect(await mark(third.identity, target, { mark_all: true })).toMatchObject({
        status: 404,
        code: "NOT_FOUND",
      });
    }
    expect(await messageCount(id)).toBe(1);
  });

  it("TC12 a guest is UNAUTHENTICATED for every message route", async () => {
    const id = await conversation();
    expect(await read(null, id)).toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(await send(null, id, { client_message_id: randomUUID(), body: "نص" })).toMatchObject({
      status: 401,
    });
    expect(await mark(null, id, { mark_all: true })).toMatchObject({ status: 401 });
  });

  it("API054 client_message_id is shown for the reader's own messages only", async () => {
    const id = await conversation();
    await say(buyer, id, "من المشتري");
    const asBuyer = pageOf(await read(buyer.identity, id)).items[0];
    const asSeller = pageOf(await read(seller.identity, id)).items[0];
    expect(asBuyer?.client_message_id).toEqual(expect.any(String));
    expect(asSeller?.client_message_id).toBeNull();
    expect(asSeller).toMatchObject({ sender_id: buyer.id, attachments: [], offer: null });
  });
});

describe("TC39 order, unread counts and the read cursor (BR31, FR64)", () => {
  it("TC39 random ids, ordered by message_seq; pages after_seq and before_seq", async () => {
    const id = await conversation();
    for (let i = 1; i <= 7; i += 1)
      await say(i % 2 === 0 ? seller : buyer, id, `رسالة ${String(i)}`);
    const latest = pageOf(await read(buyer.identity, id, { limit: "3" }));
    expect(latest.items.map((m) => m.message_seq)).toEqual([5, 6, 7]);
    expect(latest.hasMore).toBe(true);
    const older = pageOf(await read(buyer.identity, id, { before_seq: "5", limit: "3" }));
    expect(older.items.map((m) => m.message_seq)).toEqual([2, 3, 4]);
    const first = pageOf(await read(buyer.identity, id, { before_seq: "2", limit: "3" }));
    expect(first.items.map((m) => m.message_seq)).toEqual([1]);
    expect(first.hasMore).toBe(false);
    const after = pageOf(await read(buyer.identity, id, { after_seq: "4", limit: "2" }));
    expect(after.items.map((m) => m.message_seq)).toEqual([5, 6]);
    expect(after.hasMore).toBe(true);
    expect(pageOf(await read(buyer.identity, id, { after_seq: "7" })).items).toEqual([]);
    expect(await read(buyer.identity, id, { after_seq: "1", before_seq: "5" })).toMatchObject({
      status: 400,
      code: "BAD_REQUEST",
    });
  });

  it("TC39 unread counts incoming messages only; the reader's own never count", async () => {
    const id = await conversation();
    await say(buyer, id, "1");
    await say(buyer, id, "2");
    await say(seller, id, "3");
    expect((await inboxRow(buyer, id)).row?.unread_count).toBe(1);
    expect((await inboxRow(seller, id)).row?.unread_count).toBe(2);
    const { page } = await inboxRow(seller, id);
    expect(page.unreadIncomingTotal).toBeGreaterThanOrEqual(2);
  });

  it("TC39 two devices: the cursor never goes back and never passes last_seq", async () => {
    const id = await conversation();
    for (const body of ["1", "2", "3"]) await say(seller, id, body);
    expect(await mark(buyer.identity, id, { through_seq: 3 })).toMatchObject({
      status: 200,
      body: { last_read_seq: 3 },
    });
    // The older device reports a lower number later.
    expect((await mark(buyer.identity, id, { through_seq: 1 })).body).toEqual({ last_read_seq: 3 });
    expect(await mark(buyer.identity, id, { through_seq: 4 })).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      fieldErrors: [{ field: "through_seq", code: "too_big" }],
    });
    expect((await inboxRow(buyer, id)).row?.unread_count).toBe(0);
    await say(seller, id, "4");
    expect((await inboxRow(buyer, id)).row?.unread_count).toBe(1);
    expect((await mark(buyer.identity, id, { mark_all: true })).body).toEqual({ last_read_seq: 4 });
    expect((await inboxRow(buyer, id)).row?.unread_count).toBe(0);
  });

  it("FR64 API056's body: through_seq or mark_all, not both, not neither", async () => {
    const id = await conversation();
    expect(await mark(buyer.identity, id, {})).toMatchObject({
      status: 422,
      fieldErrors: [{ field: "through_seq", code: "required" }],
    });
    expect(await mark(buyer.identity, id, { through_seq: 0, mark_all: true })).toMatchObject({
      status: 400,
    });
    expect(await mark(buyer.identity, id, { through_seq: -1 })).toMatchObject({ status: 422 });
    expect((await mark(buyer.identity, id, { through_seq: 0 })).body).toEqual({
      last_read_seq: 0,
    });
  });

  it("DEC89 the first message puts the conversation in the other party's inbox, with its preview", async () => {
    const id = await conversation();
    expect((await inboxRow(seller, id)).row).toBeUndefined();
    await say(buyer, id, `سطر أول\nسطر ثاني ${"ط".repeat(100)}`);
    const { row } = await inboxRow(seller, id);
    expect(row).toMatchObject({ last_seq: 1, unread_count: 1, last_message_mine: false });
    expect(row?.last_message_preview).toBe(`سطر أول سطر ثاني ${"ط".repeat(63)}`);
    expect((await inboxRow(buyer, id)).row).toMatchObject({ last_message_mine: true });
  });

  it("FR30 the inbox is ordered by the last message", async () => {
    const first = await conversation();
    const second = await conversation();
    await say(buyer, second, "الثانية");
    await say(buyer, first, "الأولى");
    const { page } = await inboxRow(buyer, first);
    const order = page.items.map((item) => item.id).filter((id) => id === first || id === second);
    expect(order).toEqual([first, second]);
  });
});

describe("TC40 concurrent messages and a failed transaction", () => {
  it("TC40 concurrent sends from both parties get one gapless sequence without duplicates", async () => {
    const id = await conversation();
    const sends = Array.from({ length: 8 }, (_, i) =>
      send((i % 2 === 0 ? buyer : seller).identity, id, {
        client_message_id: randomUUID(),
        body: `متزامنة ${String(i)}`,
      }),
    );
    const results = await Promise.all(sends);
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
    const seqs = results.map((r) => (r.body as MessageSaved).message_seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(
      await scalar<string>(
        dbPool(),
        "select last_seq::text from public.conversation where id = $1",
        [id],
      ),
    ).toBe("8");
  });

  it("TC40 a transaction that fails after the sequence leaves no gap", async () => {
    const id = await conversation();
    await say(buyer, id, "1");
    const failed = await db
      .withActor(buyer.identity.claims, trace(), async (tx) => {
        await tx.query("select message_seq from app.send_message($1, $2, $3, null)", [
          id,
          randomUUID(),
          "لن تُحفظ",
        ]);
        throw new Error("rolled back on purpose");
      })
      .catch((error: unknown) => (error as Error).message);
    expect(failed).toBe("rolled back on purpose");
    expect((await say(seller, id, "2")).message_seq).toBe(2);
    expect(await messageCount(id)).toBe(2);
  });
});

describe("RL07 message quotas (spec, DEC90)", () => {
  it("RL07 the limits are the domain's (30 a minute and 2000 a day per member, 10 a minute per conversation)", () => {
    expect([RL07_MEMBER_PER_MINUTE, RL07_MEMBER_PER_DAY, RL07_CONVERSATION_PER_MINUTE]).toEqual([
      30, 2000, 10,
    ]);
  });

  it("RL07 a conversation takes 10 messages a minute from both parties together", async () => {
    const id = await conversation();
    await fillRl07("RL07:conversation_minute", id, "1 minute", RL07_CONVERSATION_PER_MINUTE);
    const refused = await send(seller.identity, id, {
      client_message_id: randomUUID(),
      body: "نص",
    });
    expect(refused).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(refused.retryAfter).toBeGreaterThan(0);
    expect(await messageCount(id)).toBe(0);
  });

  it("RL07 a member's minute and day quotas", async () => {
    const member = await newMember();
    const id = await conversation(member);
    await fillRl07("RL07:member_minute", member.id, "1 minute", RL07_MEMBER_PER_MINUTE);
    expect(
      await send(member.identity, id, { client_message_id: randomUUID(), body: "نص" }),
    ).toMatchObject({ code: "RATE_LIMITED" });
    await dbPool().query("delete from app.rate_limit_bucket where scope like 'RL07:%'");
    await fillRl07("RL07:member_day", member.id, "1 day", RL07_MEMBER_PER_DAY);
    expect(
      await send(member.identity, id, { client_message_id: randomUUID(), body: "نص" }),
    ).toMatchObject({ code: "RATE_LIMITED" });
    expect(await messageCount(id)).toBe(0);
  });
});

describe("privacy: the text never leaves the conversation (plan/task-5.2.md, DEC90, SEC11)", () => {
  it("DEC90 one message.new per conversation until read, fixed text, no email job, no audit", async () => {
    const id = await conversation();
    const secret = `كلمة-خاصة-${randomUUID()}`;
    const audits = (actor: string) =>
      scalar<number>(dbPool(), "select count(*)::int from app.audit_event where actor_id = $1", [
        actor,
      ]);
    const auditBefore = await audits(buyer.id);
    await say(buyer, id, secret);
    await say(buyer, id, "ثانية");
    const notices = async () =>
      (
        await dbPool().query<{ id: string; dedupe_key: string; read_at: Date | null }>(
          `select id, dedupe_key, read_at from public.notification
            where recipient_id = $1 and event_type = 'message.new' and context_id = $2
            order by created_at`,
          [seller.id, id],
        )
      ).rows;
    expect(await notices()).toHaveLength(1);
    expect(JSON.stringify(await notices())).not.toContain(secret);
    expect(
      await scalar<number>(
        dbPool(),
        "select count(*)::int from app.job where kind = 'email.send' and payload ->> 'notification_id' = any($1::text[])",
        [(await notices()).map((n) => n.id)],
      ),
    ).toBe(0);
    expect(await audits(buyer.id)).toBe(auditBefore);
    expect(
      await scalar<number>(
        dbPool(),
        "select count(*)::int from app.job where payload::text like '%' || $1 || '%'",
        [secret],
      ),
    ).toBe(0);

    // Read up to the end: the notification is read, and the next message brings a new one.
    await mark(seller.identity, id, { mark_all: true });
    expect((await notices())[0]?.read_at).not.toBeNull();
    await say(buyer, id, "ثالثة");
    expect(await notices()).toHaveLength(2);
  });
});

describe("DEC77 the message read function", () => {
  async function asCaller(identity: Identity | null, sql: string, values: unknown[]) {
    return db
      .withActor(
        identity?.claims ?? null,
        trace(),
        async (tx) => (await tx.query(sql, values)).rows,
      )
      .catch((error: unknown) => (error as { code?: string }).code);
  }

  const MESSAGES = "select message_seq::int from app.conversation_messages($1, null, null, 51)";

  it("DEC77 app.conversation_messages(): a third party reads no message of another pair's conversation", async () => {
    const id = await conversation();
    await say(buyer, id, "خاص");
    expect(await asCaller(buyer.identity, MESSAGES, [id])).toEqual([{ message_seq: 1 }]);
    expect(await asCaller(seller.identity, MESSAGES, [id])).toEqual([{ message_seq: 1 }]);
    expect(await asCaller(third.identity, MESSAGES, [id])).toEqual([]);
  });

  it("DEC77 app.conversation_messages(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, MESSAGES, [randomUUID()])).toBe("UNAUTHENTICATED");
  });
});
