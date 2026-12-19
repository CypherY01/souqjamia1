// DEC105 (plan/task-wa.md): the seller's WhatsApp number, with the real server code
// (lib/whatsapp/whatsapp.ts, the conversation paths) and the real database. API121 to API123,
// DEC105 a to i, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { blockMember } from "../../apps/web/lib/blocks/blocks.ts";
import {
  readConversation,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  messagesRequest,
  readConversationWithMessages,
  sendMessage,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import { readPublicProfile } from "../../apps/web/lib/profile/public.ts";
import {
  readMyWhatsApp,
  setWhatsApp,
  whatsAppLink,
  whatsAppMessage,
  type WhatsAppSettings,
} from "../../apps/web/lib/whatsapp/whatsapp.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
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
  await dbPool().query("delete from public.member_whatsapp where user_id = any($1::uuid[])", [
    members,
  ]);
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
         or scope like 'DEC105:%'`,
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

function put(member: Member | null, body: Record<string, unknown>): Promise<Outcome> {
  return outcome(async () =>
    Response.json(
      await setWhatsApp(jsonRequest("/api/me/whatsapp", body), ctx(member?.identity ?? null)),
    ),
  );
}

async function saveNumber(member: Member, enabled = true): Promise<WhatsAppSettings> {
  const result = await put(member, {
    country: "SA",
    number: "0551234567",
    enabled,
    expected_version: 0,
  });
  expect(result.status).toBe(200);
  return (result.body as { whatsapp: WhatsAppSettings }).whatsapp;
}

function link(member: Member | null, id: string): Promise<Outcome> {
  return outcome(async () => Response.json(await whatsAppLink(ctx(member?.identity ?? null), id)));
}

async function say(member: Member, id: string): Promise<void> {
  await sendMessage(
    jsonRequest(`/api/conversations/${id}/messages`, {
      client_message_id: randomUUID(),
      body: "رسالة تجريبية",
    }),
    ctx(member.identity),
    id,
  );
}

async function stateOf(member: Member, id: string): Promise<string> {
  const page = await readConversationWithMessages(
    ctx(member.identity),
    id,
    messagesRequest(new URLSearchParams(), 50),
  );
  return page.whatsapp;
}

/** A seller with a number on, a buyer, and the buyer's conversation on the seller's listing. */
async function pair(title = "دراجة تجريبية للواتساب") {
  const seller = await newMember("بائع واتساب تجريبي");
  const buyer = await newMember("مشتري واتساب تجريبي");
  const listing = await fixtureListing(seller.id, { title, priceMinor: 20_000 });
  await saveNumber(seller);
  const started = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(buyer.identity),
  );
  return { seller, buyer, id: started.conversation.id, listing };
}

describe("API121 and API122: the member's own number (DEC105 a, d, i)", () => {
  it("DEC105 a adds a number off by default, switches it, changes it and deletes it", async () => {
    const member = await newMember();
    expect(await readMyWhatsApp(ctx(member.identity))).toEqual({ whatsapp: null });
    const first = await saveNumber(member, false);
    expect(first).toMatchObject({
      country: "SA",
      national_number: "0551234567",
      enabled: false,
      version: 1,
    });
    const on = await put(member, {
      country: "SA",
      number: "٠٥٥١٢٣٤٥٦٧",
      enabled: true,
      expected_version: 1,
    });
    expect(on.body).toMatchObject({ whatsapp: { enabled: true, version: 2 } });
    const egypt = await put(member, {
      country: "EG",
      number: "01012345678",
      enabled: true,
      expected_version: 2,
    });
    expect(egypt.body).toMatchObject({
      whatsapp: { country: "EG", national_number: "01012345678", version: 3 },
    });
    expect(
      await scalar<string>(dbPool(), "select e164 from public.member_whatsapp where user_id = $1", [
        member.id,
      ]),
    ).toBe("+201012345678");
    const removed = await put(member, { number: null, expected_version: 3 });
    expect(removed.body).toEqual({ whatsapp: null });
    expect(await readMyWhatsApp(ctx(member.identity))).toEqual({ whatsapp: null });
  });

  it("DEC105 a a request that changes nothing keeps the version and is not counted", async () => {
    const member = await newMember();
    await saveNumber(member);
    const again = await put(member, {
      country: "SA",
      number: "551234567",
      enabled: true,
      expected_version: 1,
    });
    expect(again.body).toMatchObject({ whatsapp: { version: 1 } });
    expect(
      await scalar<string>(
        dbPool(),
        "select coalesce(sum(count), 0)::text from app.rate_limit_bucket where scope = 'DEC105:hour'",
      ),
    ).toBe("1");
  });

  it("DEC105 d an invalid number or country is VALIDATION_FAILED on its field", async () => {
    const member = await newMember();
    const landline = await put(member, {
      country: "SA",
      number: "0112345678",
      enabled: true,
      expected_version: 0,
    });
    expect(landline).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
    expect(landline.fieldErrors).toEqual([{ field: "number", code: "invalid" }]);
    const country = await put(member, {
      country: "XX",
      number: "0551234567",
      enabled: true,
      expected_version: 0,
    });
    expect(country.fieldErrors).toEqual([{ field: "country", code: "country" }]);
    const enabled = await put(member, { country: "SA", number: "0551234567", expected_version: 0 });
    expect(enabled.fieldErrors).toEqual([{ field: "enabled", code: "required" }]);
    const extra = await put(member, {
      country: "SA",
      number: "0551234567",
      enabled: true,
      expected_version: 0,
      e164: "+966551234567",
    });
    expect(extra.status).toBe(400);
  });

  it("DEC105 a an old expected_version is STATE_CONFLICT", async () => {
    const member = await newMember();
    await saveNumber(member);
    const stale = await put(member, {
      country: "SA",
      number: "0551234567",
      enabled: false,
      expected_version: 0,
    });
    expect(stale).toMatchObject({ status: 409, code: "STATE_CONFLICT" });
  });

  it("DEC105 i the 11th change in an hour is RATE_LIMITED", async () => {
    const member = await newMember();
    let version = 0;
    for (let i = 0; i < 10; i += 1) {
      const result = await put(member, {
        country: "SA",
        number: "0551234567",
        enabled: i % 2 === 0,
        expected_version: version,
      });
      expect(result.status).toBe(200);
      version = (result.body as { whatsapp: WhatsAppSettings }).whatsapp.version;
    }
    const over = await put(member, {
      country: "SA",
      number: "0551234567",
      enabled: true,
      expected_version: version,
    });
    expect(over).toMatchObject({ status: 429, code: "RATE_LIMITED" });
  });

  it("DEC105 a a guest is UNAUTHENTICATED and a suspended member ACCOUNT_RESTRICTED", async () => {
    expect(
      (await put(null, { country: "SA", number: "0551234567", enabled: true, expected_version: 0 }))
        .code,
    ).toBe("UNAUTHENTICATED");
    const member = await newMember();
    await changeMember(member.id, SUSPEND);
    try {
      const result = await put(member, {
        country: "SA",
        number: "0551234567",
        enabled: true,
        expected_version: 0,
      });
      expect(result.code).toBe("ACCOUNT_RESTRICTED");
    } finally {
      await changeMember(member.id, UNSUSPEND);
    }
  });
});

describe("API123 and the conversation page (DEC105 b, c, e, g)", () => {
  it("DEC105 b the buyer sees the line until the seller replies, then the button opens wa.me", async () => {
    const { seller, buyer, id } = await pair("دراجة «سريعة» & خفيفة");
    expect(await stateOf(buyer, id)).toBe("after_reply");
    expect(await link(buyer, id)).toMatchObject({ status: 404, code: "NOT_FOUND" });
    await say(buyer, id);
    expect(await stateOf(buyer, id)).toBe("after_reply");
    expect(await stateOf(seller, id)).toBe("none");
    await say(seller, id);
    expect(await stateOf(buyer, id)).toBe("available");
    expect(await stateOf(seller, id)).toBe("shown");
    const result = await link(buyer, id);
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      url: `https://wa.me/966551234567?text=${encodeURIComponent(
        whatsAppMessage("دراجة «سريعة» & خفيفة"),
      )}`,
    });
    expect(whatsAppMessage("دراجة")).toBe("مرحباً، أتواصل معك بخصوص «دراجة» من سوق الجامعة.");
  });

  it("DEC105 b a wanted request's seller is the member who answers it", async () => {
    const requester = await newMember("صاحب طلب واتساب");
    const responder = await newMember("مجيب طلب واتساب");
    const wanted = await fixtureWanted(requester.id, { title: "مطلوب كتاب تجريبي للواتساب" });
    await saveNumber(responder);
    await saveNumber(requester);
    const started = await startConversation(
      jsonRequest("/api/conversations", { wanted_id: wanted }),
      ctx(responder.identity),
    );
    const id = started.conversation.id;
    await say(responder, id);
    // The requester is the buyer: the responder's number, never the requester's.
    expect(await stateOf(requester, id)).toBe("available");
    expect(await stateOf(responder, id)).toBe("shown");
    expect((await link(responder, id)).code).toBe("NOT_FOUND");
    expect((await link(requester, id)).status).toBe(200);
  });

  it("DEC105 c nothing without a number, or with the number off, and no line either", async () => {
    const seller = await newMember();
    const buyer = await newMember();
    const listing = await fixtureListing(seller.id, { title: "إعلان بلا رقم" });
    const started = await startConversation(
      jsonRequest("/api/conversations", { listing_id: listing }),
      ctx(buyer.identity),
    );
    const id = started.conversation.id;
    await say(seller, id);
    expect(await stateOf(buyer, id)).toBe("none");
    await saveNumber(seller, false);
    expect(await stateOf(buyer, id)).toBe("none");
    expect((await link(buyer, id)).code).toBe("NOT_FOUND");
  });

  it("DEC105 c a block either way hides the button and refuses the link", async () => {
    for (const blocker of ["seller", "buyer"] as const) {
      const { seller, buyer, id } = await pair();
      await say(seller, id);
      const by = blocker === "seller" ? seller : buyer;
      const other = blocker === "seller" ? buyer : seller;
      await blockMember(ctx(by.identity), other.id);
      expect(await stateOf(buyer, id)).toBe("none");
      expect(await stateOf(seller, id)).toBe("none");
      expect((await link(buyer, id)).code).toBe("NOT_FOUND");
    }
  });

  it("DEC105 c a suspended seller or buyer: no button and no link", async () => {
    const { seller, buyer, id } = await pair();
    await say(seller, id);
    await changeMember(seller.id, SUSPEND);
    try {
      expect(await stateOf(buyer, id)).toBe("none");
      expect((await link(buyer, id)).code).toBe("NOT_FOUND");
    } finally {
      await changeMember(seller.id, UNSUSPEND);
    }
    expect(await stateOf(buyer, id)).toBe("available");
    await changeMember(buyer.id, SUSPEND);
    try {
      expect((await link(buyer, id)).code).toBe("ACCOUNT_RESTRICTED");
    } finally {
      await changeMember(buyer.id, UNSUSPEND);
    }
  });

  it("DEC105 c a third party and a guest get the same 404, and the seller gets no link", async () => {
    const { seller, id } = await pair();
    await say(seller, id);
    const third = await newMember();
    expect((await link(third, id)).code).toBe("NOT_FOUND");
    expect((await link(seller, id)).code).toBe("NOT_FOUND");
    expect((await link(third, randomUUID())).code).toBe("NOT_FOUND");
    expect((await link(third, "not-a-uuid")).code).toBe("NOT_FOUND");
    expect((await link(null, id)).code).toBe("UNAUTHENTICATED");
  });

  it("DEC105 e the 31st link in an hour is RATE_LIMITED", async () => {
    const { seller, buyer, id } = await pair();
    await say(seller, id);
    for (let i = 0; i < 30; i += 1) expect((await link(buyer, id)).status).toBe(200);
    expect(await link(buyer, id)).toMatchObject({ status: 429, code: "RATE_LIMITED" });
  });

  it("DEC105 i the number appears in no conversation read and not on the public profile", async () => {
    const { seller, buyer, id } = await pair();
    await say(seller, id);
    const detail = JSON.stringify(await readConversation(ctx(buyer.identity), id));
    expect(detail).not.toContain("551234567");
    const page = JSON.stringify(
      await readConversationWithMessages(
        ctx(buyer.identity),
        id,
        messagesRequest(new URLSearchParams(), 50),
      ),
    );
    expect(page).not.toContain("551234567");
    for (const claims of [buyer.identity.claims, null]) {
      const profile = await readPublicProfile(
        {
          db,
          traceId: trace(),
          appSecret: TEST_APP_SECRET,
          supabaseUrl: inject("stack").apiUrl,
          claims,
        },
        seller.id,
      );
      expect(profile).not.toBeNull();
      expect(JSON.stringify(profile)).not.toContain("551234567");
    }
  });
});

describe("DEC105 h: account deletion", () => {
  it("DEC105 h a deletion request deletes the number at once", async () => {
    const member = await newMember();
    await saveNumber(member);
    await dbPool().query(
      "update public.account_control set deletion_requested_at = now() where user_id = $1",
      [member.id],
    );
    try {
      expect(
        await scalar<string>(
          dbPool(),
          "select count(*)::text from public.member_whatsapp where user_id = $1",
          [member.id],
        ),
      ).toBe("0");
    } finally {
      await dbPool().query(
        "update public.account_control set deletion_requested_at = null where user_id = $1",
        [member.id],
      );
    }
  });
});

describe("DEC77: the WhatsApp reads", () => {
  async function asCaller(identity: Identity | null, sql: string, values: unknown[]) {
    return db
      .withActor(
        identity?.claims ?? null,
        trace(),
        async (tx) => (await tx.query(sql, values)).rows,
      )
      .catch((error: unknown) => (error as { code?: string; message?: string }).message);
  }

  it("DEC77 app.my_whatsapp(): another member's session reads only its own number", async () => {
    const owner = await newMember();
    await saveNumber(owner);
    const third = await newMember();
    expect(await asCaller(third.identity, "select e164 from app.my_whatsapp()", [])).toEqual([]);
    expect(await asCaller(owner.identity, "select e164 from app.my_whatsapp()", [])).toEqual([
      { e164: "+966551234567" },
    ]);
  });

  it("DEC77 app.my_whatsapp(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, "select e164 from app.my_whatsapp()", [])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.whatsapp_state(): a third party reads no row", async () => {
    const { seller, id } = await pair();
    await say(seller, id);
    const third = await newMember();
    expect(
      await asCaller(third.identity, "select state from app.whatsapp_state($1)", [id]),
    ).toEqual([]);
  });

  it("DEC77 app.whatsapp_state(): a guest is UNAUTHENTICATED", async () => {
    const { id } = await pair();
    expect(await asCaller(null, "select state from app.whatsapp_state($1)", [id])).toBe(
      "UNAUTHENTICATED",
    );
  });
});
