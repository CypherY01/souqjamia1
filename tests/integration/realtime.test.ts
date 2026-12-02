// Task 5.4 (plan/task-5.4.md, DEC92): realtime updates through the real local Supabase Realtime,
// with the real server code (lib/realtime/token.ts, API120) and the real database. FR40, FR41,
// FR49, FR64, TC12, TC40, TC42, TC56, TC67.
// Needs `pnpm db:start` (Realtime with private channels only) and applied migrations; run with
// `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import {
  REALTIME_SUBSCRIBE_STATES,
  createClient,
  type RealtimeChannel,
} from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  markRead,
  sendMessage,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import {
  REALTIME_TOKEN_SECONDS,
  issueRealtimeToken,
  signRealtimeToken,
} from "../../apps/web/lib/realtime/token.ts";
import { jsonRequest, outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { limitedSession, memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember, type TestMember } from "./_harness/users.ts";
import { changeMember, signOutSession, webDb } from "./_harness/web.ts";

const db = webDb();

interface Member {
  id: string;
  auth: TestMember;
  identity: Identity;
}

/** createClient through a function: its inferred type, not createClient's generic default. */
function newClient(jwt: { value: string | null } | null) {
  const stack = inject("stack");
  return createClient(stack.apiUrl, stack.publishableKey, {
    ...(jwt === null ? {} : { accessToken: () => Promise.resolve(jwt.value) }),
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
type Client = ReturnType<typeof newClient>;

const members: string[] = [];
const clients: Client[] = [];

async function newMember(name?: string): Promise<Member> {
  const auth = await signUpMember(name);
  const { identity } = await memberIdentity(auth);
  members.push(auth.id);
  return { id: auth.id, auth, identity };
}

let seller: Member;
let buyer: Member;
let third: Member;

beforeAll(async () => {
  seller = await newMember("بائع فوري تجريبي");
  buyer = await newMember("مشتري فوري تجريبي");
  third = await newMember();
});

beforeEach(async () => {
  await dbPool().query(
    "delete from app.rate_limit_bucket where scope like 'RL07:%' or scope like 'RL06:%' or scope like 'DEC92:%'",
  );
});

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.removeAllChannels();
    void client.realtime.disconnect();
  }
});

afterAll(async () => {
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

function tokenCtx(identity: Identity | null) {
  return {
    db,
    jwtSecret: inject("stack").jwtSecret,
    traceId: trace(),
    identity: () => Promise.resolve(identity),
  };
}

async function token(member: Member): Promise<string> {
  return (await issueRealtimeToken(tokenCtx(member.identity))).token;
}

async function conversation(): Promise<string> {
  const listing = await fixtureListing(seller.id, {
    title: "إعلان فوري تجريبي",
    priceMinor: 35000,
    negotiable: true,
  });
  const result = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(buyer.identity),
  );
  return result.conversation.id;
}

async function say(member: Member, id: string, body = "رسالة فورية تجريبية"): Promise<number> {
  const result = await sendMessage(
    jsonRequest(`/api/conversations/${id}/messages`, { client_message_id: randomUUID(), body }),
    ctx(member.identity),
    id,
  );
  return result.message.message_seq;
}

interface Listener {
  status: string;
  /** The token the accessToken callback gives (a renewal replaces it, as the browser does). */
  jwt: { value: string | null };
  events: Record<string, unknown>[];
  channel: RealtimeChannel;
  client: Client;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Joins `topic` with `jwt` (null: the publishable key only) and waits for the join's answer. */
async function listen(
  jwt: string | null,
  topic: string,
  options: { private?: boolean } = {},
): Promise<Listener> {
  const holder = { value: jwt };
  const client = newClient(jwt === null ? null : holder);
  clients.push(client);
  if (jwt !== null) await client.realtime.setAuth();
  const channel = client.channel(topic, { config: { private: options.private ?? true } });
  const listener: Listener = { status: "pending", jwt: holder, events: [], channel, client };
  channel.on("broadcast", { event: "*" }, (message: { payload?: unknown }) => {
    listener.events.push(message.payload as Record<string, unknown>);
  });
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 10_000);
    channel.subscribe((status, error) => {
      listener.status = error === undefined ? status : `${status}: ${error.message}`;
      if (status !== REALTIME_SUBSCRIBE_STATES.CLOSED) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return listener;
}

async function until(check: () => boolean, ms = 6000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(100);
  }
  return check();
}

function typesOf(listener: Listener): unknown[] {
  return listener.events.map((event) => event.type);
}

describe("API120: the Realtime token (DEC92)", () => {
  it("an active member gets a two-minute token with role souq_realtime and nothing else", async () => {
    const result = await issueRealtimeToken(tokenCtx(buyer.identity));
    const [, payload] = result.token.split(".");
    const claims = JSON.parse(Buffer.from(payload ?? "", "base64url").toString()) as Record<
      string,
      unknown
    >;
    expect(Object.keys(claims).sort()).toEqual(["aud", "exp", "iat", "role", "session_id", "sub"]);
    // sub is not a bare user id, so Supabase Auth refuses the token (task 5.4 deviation 1).
    expect(claims).toMatchObject({
      sub: `realtime:${buyer.id}`,
      session_id: buyer.identity.sessionId,
      role: "souq_realtime",
      aud: "realtime",
    });
    expect(Number(claims.exp) - Number(claims.iat)).toBe(REALTIME_TOKEN_SECONDS);
    expect(REALTIME_TOKEN_SECONDS).toBe(120);
    expect(result.user_id).toBe(buyer.id);
  });

  it("a guest and a limited session (DEC73) get no token", async () => {
    const guest = await outcome(async () =>
      Response.json(await issueRealtimeToken(tokenCtx(null))),
    );
    expect(guest.status).toBe(401);
    const limited = await limitedSession();
    const { identity } = await memberIdentity(limited);
    const refused = await outcome(async () =>
      Response.json(await issueRealtimeToken(tokenCtx(identity))),
    );
    expect(refused.status).toBe(403);
    expect(refused.code).toBe("RECOVERY_SESSION_ONLY");
  });

  it("DEC92: 120 tokens per session and hour, then RATE_LIMITED", async () => {
    await dbPool().query(
      `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
       select 'DEC92:session_hour', sha256(convert_to($1, 'UTF8')),
              app.rate_limit_window_start('1 hour'), 119,
              app.rate_limit_window_start('1 hour') + interval '2 hours'`,
      [third.identity.sessionId],
    );
    expect((await outcome(() => token(third).then(() => Response.json({})))).status).toBe(200);
    const over = await outcome(() => token(third).then(() => Response.json({})));
    expect(over.status).toBe(429);
    expect(over.code).toBe("RATE_LIMITED");
  });

  it("the token is good for Realtime only: PostgREST, Storage and Auth refuse it", async () => {
    const stack = inject("stack");
    const jwt = await token(buyer);
    const headers = { apikey: stack.publishableKey, authorization: `Bearer ${jwt}` };
    const rest = await fetch(`${stack.apiUrl}/rest/v1/category?select=id`, { headers });
    expect([401, 403]).toContain(rest.status);
    const storage = await fetch(`${stack.apiUrl}/storage/v1/bucket`, { headers });
    expect(storage.ok).toBe(false);
    // Auth refuses it: sub is realtime:{id}, not a user id (deviation 1 in plan/task-5.4.md).
    const auth = await fetch(`${stack.apiUrl}/auth/v1/user`, { headers });
    expect(auth.ok).toBe(false);
    expect(await auth.text()).not.toContain(buyer.auth.email);
  });
});

describe("private channels (FR40, TC12, TC42)", () => {
  it("TC42: both parties get message.created (number only) and inbox.changed after the commit", async () => {
    const id = await conversation();
    const sellerConversation = await listen(await token(seller), `conversation:${id}`);
    const buyerInbox = await listen(await token(buyer), `user:${buyer.id}`);
    const sellerInbox = await listen(await token(seller), `user:${seller.id}`);
    expect(sellerConversation.status).toBe("SUBSCRIBED");
    expect(buyerInbox.status).toBe("SUBSCRIBED");
    const seq = await say(buyer, id, "نص لا يصل إلى البث");
    expect(await until(() => sellerConversation.events.length > 0)).toBe(true);
    const event = sellerConversation.events[0] ?? {};
    // realtime.send adds its own id; nothing else: no text, name, amount or image link.
    expect(Object.keys(event).sort()).toEqual([
      "conversation_id",
      "id",
      "message_seq",
      "type",
      "v",
    ]);
    expect(event).toMatchObject({
      type: "message.created",
      v: 1,
      conversation_id: id,
      message_seq: seq,
    });
    expect(JSON.stringify(sellerConversation.events)).not.toContain("نص لا يصل");
    expect(await until(() => typesOf(buyerInbox).includes("inbox.changed"))).toBe(true);
    expect(await until(() => typesOf(sellerInbox).includes("inbox.changed"))).toBe(true);
    expect(buyerInbox.events.find((e) => e.type === "inbox.changed")).toMatchObject({
      conversation_id: id,
      last_seq: seq,
    });
  });

  it("TC12: a third party cannot join the conversation or another member's channel", async () => {
    const id = await conversation();
    const jwt = await token(third);
    const onConversation = await listen(jwt, `conversation:${id}`);
    const onUser = await listen(jwt, `user:${seller.id}`);
    expect(onConversation.status).toMatch(/^CHANNEL_ERROR/);
    expect(onUser.status).toMatch(/^CHANNEL_ERROR/);
    await say(buyer, id);
    await sleep(1500);
    expect(onConversation.events).toEqual([]);
    expect(onUser.events).toEqual([]);
  });

  it("a guest (publishable key, no token) cannot join a private channel", async () => {
    const id = await conversation();
    const guest = await listen(null, `conversation:${id}`);
    expect(guest.status).toMatch(/^CHANNEL_ERROR/);
  });

  it("DEC92 item f: public channels are refused (private channels only)", async () => {
    // Realtime reads its tenant row again within about 15 seconds of pnpm db:start.
    let status = "";
    const end = Date.now() + 25_000;
    while (Date.now() < end) {
      const open = await listen(null, `public-${randomUUID()}`, { private: false });
      status = open.status;
      if (status.includes("PrivateOnly")) break;
      await sleep(2000);
    }
    expect(status).toMatch(/PrivateOnly/);
  }, 40_000);

  it("unknown topics and malformed ids are refused", async () => {
    const jwt = await token(buyer);
    expect((await listen(jwt, "conversation:not-a-uuid")).status).toMatch(/^CHANNEL_ERROR/);
    expect((await listen(jwt, `listing:${randomUUID()}`)).status).toMatch(/^CHANNEL_ERROR/);
    expect((await listen(jwt, `conversation:${randomUUID()}`)).status).toMatch(/^CHANNEL_ERROR/);
  });

  it("a member cannot broadcast: the other party receives nothing", async () => {
    const id = await conversation();
    const receiver = await listen(await token(seller), `conversation:${id}`);
    const sender = await listen(await token(buyer), `conversation:${id}`);
    expect(sender.status).toBe("SUBSCRIBED");
    await sender.channel.send({
      type: "broadcast",
      event: "message.created",
      payload: { type: "message.created", v: 1, conversation_id: id, message_seq: 999 },
    });
    await sleep(1500);
    expect(receiver.events).toEqual([]);
  });

  it("TC40: a rolled-back write sends no event; the same write committed does", async () => {
    const id = await conversation();
    const listener = await listen(await token(seller), `conversation:${id}`);
    const client = await dbPool().connect();
    try {
      await client.query("begin");
      await client.query(
        "select app.realtime_notify($1, 'message.created', jsonb_build_object('message_seq', 77))",
        [`conversation:${id}`],
      );
      await client.query("rollback");
    } finally {
      client.release();
    }
    await sleep(1500);
    expect(listener.events).toEqual([]);
    await dbPool().query(
      "select app.realtime_notify($1, 'message.created', jsonb_build_object('message_seq', 78))",
      [`conversation:${id}`],
    );
    expect(await until(() => listener.events.length === 1)).toBe(true);
  });

  it("FR64: read.changed reaches the reader's own channel; notifications.changed the recipient's", async () => {
    const id = await conversation();
    const sellerInbox = await listen(await token(seller), `user:${seller.id}`);
    const seq = await say(buyer, id);
    expect(await until(() => typesOf(sellerInbox).includes("notifications.changed"))).toBe(true);
    await markRead(
      jsonRequest(`/api/conversations/${id}/read`, { through_seq: seq }),
      ctx(seller.identity),
      id,
    );
    expect(await until(() => typesOf(sellerInbox).includes("read.changed"))).toBe(true);
    expect(sellerInbox.events.find((e) => e.type === "read.changed")).toMatchObject({
      conversation_id: id,
      last_read_seq: seq,
    });
  });
});

describe("losing access cuts the subscription (FR49, TC56, TC67, DEC89)", () => {
  /** A token renewal on the open channel, as supabase-js does on each heartbeat. */
  async function renew(listener: Listener, member: Member): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const jwt = signRealtimeToken(
      {
        sub: member.id,
        session_id: member.identity.sessionId,
        iat: now,
        // Never the same bytes as the first token (same second): supabase-js sends a token
        // only when it changed.
        exp: now + REALTIME_TOKEN_SECONDS - 7,
      },
      inject("stack").jwtSecret,
    );
    listener.jwt.value = jwt;
    await listener.client.realtime.setAuth();
    await sleep(1500);
  }

  it("TC56: after logout no token, no join, and a renewal ends the open subscription", async () => {
    const leaving = await newMember();
    const { identity } = await memberIdentity(leaving.auth);
    const member = { ...leaving, identity };
    const open = await listen(await token(member), `user:${member.id}`);
    expect(open.status).toBe("SUBSCRIBED");
    await signOutSession(leaving.auth.accessToken);
    const refused = await outcome(() => token(member).then(() => Response.json({})));
    expect(refused.status).toBe(401);
    await renew(open, member);
    await dbPool().query("select app.realtime_notify($1, 'notifications.changed', '{}'::jsonb)", [
      `user:${member.id}`,
    ]);
    await sleep(1500);
    expect(open.events).toEqual([]);
  });

  it("TC67: a suspended account gets no token, no join, and is cut at the next renewal", async () => {
    const id = await conversation();
    const open = await listen(await token(seller), `conversation:${id}`);
    expect(open.status).toBe("SUBSCRIBED");
    const jwt = await token(seller);
    await changeMember(seller.id, SUSPEND);
    try {
      const refused = await outcome(() => token(seller).then(() => Response.json({})));
      expect(refused.code).toBe("ACCOUNT_RESTRICTED");
      expect((await listen(jwt, `conversation:${id}`)).status).toMatch(/^CHANNEL_ERROR/);
      await renew(open, seller);
      await dbPool().query(
        "select app.realtime_notify($1, 'message.created', jsonb_build_object('message_seq', 1))",
        [`conversation:${id}`],
      );
      await sleep(1500);
      expect(open.events).toEqual([]);
    } finally {
      await changeMember(seller.id, UNSUSPEND);
    }
  });

  it("a deletion request ends joins; a hidden other party ends the conversation's channel (DEC89)", async () => {
    const id = await conversation();
    const buyerJwt = await token(buyer);
    await changeMember(seller.id, REQUEST_DELETION);
    try {
      expect((await listen(buyerJwt, `conversation:${id}`)).status).toMatch(/^CHANNEL_ERROR/);
      expect((await listen(buyerJwt, `user:${buyer.id}`)).status).toBe("SUBSCRIBED");
      const sellerOld = await listen(await tokenBefore(seller), `user:${seller.id}`);
      expect(sellerOld.status).toMatch(/^CHANNEL_ERROR/);
    } finally {
      await changeMember(seller.id, CANCEL_DELETION);
    }
  });

  it("DEC92 DEC95 a block in either direction refuses the conversation's channel and ends it at the next renewal", async () => {
    const id = await conversation();
    const open = await listen(await token(buyer), `conversation:${id}`);
    expect(open.status).toBe("SUBSCRIBED");
    await dbPool().query("insert into public.block (blocker_id, blocked_id) values ($1, $2)", [
      seller.id,
      buyer.id,
    ]);
    try {
      expect((await listen(await token(buyer), `conversation:${id}`)).status).toMatch(
        /^CHANNEL_ERROR/,
      );
      expect((await listen(await token(seller), `conversation:${id}`)).status).toMatch(
        /^CHANNEL_ERROR/,
      );
      // The member's own channel stays (notifications, inbox).
      expect((await listen(await token(buyer), `user:${buyer.id}`)).status).toBe("SUBSCRIBED");
      await renew(open, buyer);
      await dbPool().query(
        "select app.realtime_notify($1, 'message.created', jsonb_build_object('message_seq', 1))",
        [`conversation:${id}`],
      );
      await sleep(1500);
      expect(open.events).toEqual([]);
    } finally {
      await dbPool().query("delete from public.block where blocker_id = $1 and blocked_id = $2", [
        seller.id,
        buyer.id,
      ]);
    }
  });

  /** A token signed directly, as one issued before the change would be. */
  function tokenBefore(member: Member): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return Promise.resolve(
      signRealtimeToken(
        { sub: member.id, session_id: member.identity.sessionId, iat: now, exp: now + 60 },
        inject("stack").jwtSecret,
      ),
    );
  }
});
