// Task 5.3 (plan/task-5.3.md): private chat images with the real server code
// (lib/media/uploads.ts, lib/conversations/messages.ts, lib/media/access.ts), the real database,
// the real Storage and the worker's real image.process. FR69, FR61, BR26, DEC21, DEC91, API037,
// API041, API052, API054, API055, TC12, TC13, TC25, TC41, TC75, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  inboxRequest,
  readMyConversations,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  messagesRequest,
  readMessages,
  sendMessage,
  type MessagePage,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import { mediaAccess, type MediaAccess } from "../../apps/web/lib/media/access.ts";
import { png } from "../fixtures/images/index.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { listingInput, publishOutcome, readyImage } from "./_harness/listings.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { patchProfile } from "./_harness/profile.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import {
  assertRan,
  authorize,
  runImageProcess,
  signer,
  trace,
  uploadImage,
} from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import {
  changeMember,
  webDb,
  withdrawAcknowledgments,
  acknowledgeCurrentPolicies,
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
  seller = await newMember("بائع صور تجريبي");
  buyer = await newMember("مشتري صور تجريبي");
  third = await newMember();
});

afterAll(async () => {
  // The fixtures leave the local market (conversations, messages and images stay: RET04).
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

// RL06, RL07 and RL09 (the uploads) start empty in each test (the files run one at a time).
beforeEach(async () => {
  await dbPool().query(
    "delete from app.rate_limit_bucket where scope like 'RL07:%' or scope like 'RL06:%' or scope like 'RL09:%'",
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

async function conversation(starter: Member = buyer, owner: Member = seller): Promise<string> {
  const listing = await fixtureListing(owner.id, { title: "إعلان صور تجريبي", priceMinor: 9000 });
  const result = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(starter.identity),
  );
  return result.conversation.id;
}

/** One processed chat image of the member for the conversation. */
async function chatImage(member: Member, conversationId: string, process = true): Promise<string> {
  const bytes = await png(320, 240);
  const { id } = await uploadImage(db, member.identity, bytes, "image/png", {
    purpose: "chat",
    width: 320,
    height: 240,
    context_id: conversationId,
  });
  if (process) assertRan(await runImageProcess(id));
  return id;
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

function read(identity: Identity | null, id: string): Promise<Outcome> {
  return outcome(async () =>
    Response.json(await readMessages(ctx(identity), id, messagesRequest(new URLSearchParams()))),
  );
}

function access(
  identity: Identity | null,
  mediaId: string,
  body: Record<string, unknown>,
): Promise<Outcome> {
  return outcome(async () =>
    Response.json(
      await mediaAccess(jsonRequest(`/api/media/${mediaId}/access`, body), mediaId, ctx(identity)),
    ),
  );
}

function authorizeChat(identity: Identity | null, contextId: string | undefined): Promise<Outcome> {
  return outcome(async () =>
    Response.json(
      await authorize(db, identity, {
        purpose: "chat",
        bytes: 1000,
        mime: "image/png",
        width: 10,
        height: 10,
        ...(contextId === undefined ? {} : { context_id: contextId }),
      }),
    ),
  );
}

/** The expiry of a Storage signed link, from its token (a JWT), minus its issue time. */
function linkLifetimeSeconds(url: string): number {
  const token = new URL(url).searchParams.get("token") ?? "";
  const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as {
    exp: number;
    iat: number;
  };
  return payload.exp - payload.iat;
}

describe("task 5.3: chat images (FR69, DEC21, DEC91)", () => {
  it("DEC91 an image message: images in order, optional text, 60-second private links", async () => {
    const id = await conversation();
    const first = await chatImage(buyer, id);
    const second = await chatImage(buyer, id);
    const sent = await send(buyer.identity, id, {
      client_message_id: randomUUID(),
      media_ids: [second, first],
    });
    expect(sent.status, JSON.stringify(sent)).toBe(201);
    await send(buyer.identity, id, {
      client_message_id: randomUUID(),
      body: "  مع نص  ",
      media_ids: [await chatImage(buyer, id)],
    });

    for (const member of [buyer, seller]) {
      const page = (await read(member.identity, id)).body as MessagePage;
      const [images, withText] = page.items;
      expect(images?.type).toBe("image");
      expect(images?.body).toBeNull();
      expect(images?.attachments.map((a) => [a.media_id, a.position])).toEqual([
        [second, 1],
        [first, 2],
      ]);
      expect(withText?.body).toBe("مع نص");
      for (const attachment of images?.attachments ?? []) {
        const url = attachment.preview?.url ?? "";
        expect(url).toContain("/storage/v1/object/sign/media-private/");
        expect(url).toContain(`${attachment.media_id}/w600.webp`);
        expect(linkLifetimeSeconds(url)).toBeLessThanOrEqual(60);
        expect((await fetch(url)).status).toBe(200);
      }
    }
    // An attached image is kept by media.cleanup (RET01 ends; RET04 applies, task 8.1).
    expect(
      await scalar(dbPool(), "select expires_at from public.media_asset where id = $1", [first]),
    ).toBeNull();
  });

  it("DEC91 a text message is text, an image message without images is refused at commit", async () => {
    const id = await conversation();
    expect(
      await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [] }),
    ).toMatchObject({ status: 422, fieldErrors: [{ field: "body", code: "required" }] });
    expect(
      await send(buyer.identity, id, {
        client_message_id: randomUUID(),
        media_ids: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
      }),
    ).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
    const image = randomUUID();
    expect(
      await send(buyer.identity, id, {
        client_message_id: randomUUID(),
        media_ids: [image, image],
      }),
    ).toMatchObject({ status: 422, fieldErrors: [{ field: "media_ids", code: "duplicate" }] });
    const code = await dbPool()
      .query(
        `insert into public.message (conversation_id, message_seq, sender_id, type, client_message_id)
         values ($1, 1000, $2, 'image', gen_random_uuid())`,
        [id, buyer.id],
      )
      .then(() => "inserted")
      .catch((error: unknown) => (error as { code?: string }).code);
    expect(code).toBe("23514");
  });

  it("TC13 the same client_message_id with other images is IDEMPOTENCY_CONFLICT", async () => {
    const id = await conversation();
    const [a, b] = [await chatImage(buyer, id), await chatImage(buyer, id)];
    const key = randomUUID();
    expect(
      (await send(buyer.identity, id, { client_message_id: key, media_ids: [a] })).status,
    ).toBe(201);
    expect(
      (await send(buyer.identity, id, { client_message_id: key, media_ids: [a] })).status,
    ).toBe(200);
    expect(
      await send(buyer.identity, id, { client_message_id: key, media_ids: [b] }),
    ).toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
    expect(
      await send(buyer.identity, id, { client_message_id: key, body: "نص", media_ids: [a] }),
    ).toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
    // The image is in one message only (message_attachment_media_once).
    expect(
      await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [a] }),
    ).toMatchObject({
      status: 422,
      code: "MEDIA_INVALID",
      fieldErrors: [{ field: "media_ids.0" }],
    });
    expect(
      await scalar(
        dbPool(),
        "select count(*)::int from public.message where conversation_id = $1",
        [id],
      ),
    ).toBe(1);
  });

  it("TC75 another member's upload, another conversation's image, a pending one and an expired one", async () => {
    const id = await conversation();
    const other = await conversation(third, seller);
    const sellers = await chatImage(seller, id);
    expect(
      await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [sellers] }),
    ).toMatchObject({
      status: 422,
      code: "MEDIA_INVALID",
      fieldErrors: [{ field: "media_ids.0" }],
    });
    const elsewhere = await chatImage(third, other);
    expect(
      await send(third.identity, other, {
        client_message_id: randomUUID(),
        media_ids: [elsewhere],
      }),
    ).toMatchObject({ status: 201 });
    const forOther = await chatImage(seller, id);
    // An image uploaded for one conversation cannot be sent in another (context substitution).
    const sellerAndThird = other;
    expect(
      await send(seller.identity, sellerAndThird, {
        client_message_id: randomUUID(),
        media_ids: [forOther],
      }),
    ).toMatchObject({ status: 422, code: "MEDIA_INVALID" });
    const pending = await chatImage(buyer, id, false);
    expect(
      await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [pending] }),
    ).toMatchObject({
      status: 422,
      code: "MEDIA_NOT_READY",
      fieldErrors: [{ field: "media_ids.0" }],
    });
    const expired = await chatImage(buyer, id);
    await dbPool().query(
      "update public.media_asset set expires_at = now() - interval '1 second' where id = $1",
      [expired],
    );
    expect(
      await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [expired] }),
    ).toMatchObject({ status: 422, code: "MEDIA_INVALID" });
    const listingImage = await readyImage(db, buyer.identity);
    expect(
      await send(buyer.identity, id, {
        client_message_id: randomUUID(),
        media_ids: [listingImage],
      }),
    ).toMatchObject({ status: 422, code: "MEDIA_INVALID" });
  });

  it("TC75 a chat image is refused as an avatar and as a listing image", async () => {
    const id = await conversation();
    const image = await chatImage(buyer, id);
    expect(await patchProfile(db, buyer.identity, buyer.id, { avatar_id: image })).toMatchObject({
      status: 422,
      code: "MEDIA_INVALID",
      fieldErrors: [{ field: "avatar_id" }],
    });
    expect(await publishOutcome(db, buyer.identity, await listingInput([image]))).toMatchObject({
      status: 422,
      code: "MEDIA_INVALID",
      fieldErrors: [{ field: "media_ids.0" }],
    });
  });

  it("API037 chat needs a conversation of the member whose other party is visible", async () => {
    const id = await conversation();
    expect((await authorizeChat(buyer.identity, id)).status).toBe(200);
    expect((await authorizeChat(seller.identity, id)).status).toBe(200);
    for (const [identity, context] of [
      [third.identity, id],
      [buyer.identity, randomUUID()],
      [buyer.identity, undefined],
    ] as const) {
      expect(await authorizeChat(identity, context)).toMatchObject({
        status: 422,
        fieldErrors: [{ field: "context_id", code: "not_found" }],
      });
    }
    await changeMember(
      seller.id,
      "update public.account_control set deletion_requested_at = now() where user_id = $1",
    );
    try {
      expect(await authorizeChat(buyer.identity, id)).toMatchObject({
        status: 403,
        code: "FORBIDDEN",
      });
    } finally {
      await changeMember(
        seller.id,
        "update public.account_control set deletion_requested_at = null where user_id = $1",
      );
    }
  });

  it("TC25 a member without the current terms uploads and sends no image", async () => {
    const id = await conversation();
    const image = await chatImage(buyer, id);
    await withdrawAcknowledgments(buyer.id);
    try {
      expect((await authorizeChat(buyer.identity, id)).status).toBe(403);
      expect(
        (await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [image] }))
          .status,
      ).toBe(403);
    } finally {
      await acknowledgeCurrentPolicies(buyer.id);
    }
  });

  it("TC41 API041: the parties get a 60-second w1200 link, anyone else the same 404", async () => {
    const id = await conversation();
    const image = await chatImage(buyer, id);
    await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [image] });
    for (const member of [buyer, seller]) {
      const result = await access(member.identity, image, { conversation_id: id });
      expect(result.status, JSON.stringify(result)).toBe(200);
      const link = (result.body as MediaAccess).url;
      expect(link).toContain(`/media-private/${image}/w1200.webp`);
      expect(linkLifetimeSeconds(link)).toBeLessThanOrEqual(60);
      expect((await fetch(link)).status).toBe(200);
    }
    const other = await conversation(third, seller);
    for (const [identity, body] of [
      [third.identity, { conversation_id: id }],
      [third.identity, { conversation_id: other }],
      // TC41 context substitution: a party asks with another conversation they are in.
      [seller.identity, { conversation_id: other }],
      [buyer.identity, { conversation_id: randomUUID() }],
      // DEC91 c: the card and evidence images come with tasks 7.6 and 7.2.
      [buyer.identity, { verification_request_id: randomUUID() }],
      [buyer.identity, { report_id: randomUUID() }],
    ] as const) {
      expect(await access(identity, image, body)).toMatchObject({
        status: 404,
        code: "NOT_FOUND",
      });
    }
    expect(await access(buyer.identity, "not-a-uuid", { conversation_id: id })).toMatchObject({
      status: 404,
    });
    expect(await access(buyer.identity, image, {})).toMatchObject({ status: 400 });
    expect(await access(null, image, { conversation_id: id })).toMatchObject({ status: 401 });
    // An unsent image is not reachable through API041, even by its owner (API039 is theirs).
    const unsent = await chatImage(buyer, id);
    expect(await access(buyer.identity, unsent, { conversation_id: id })).toMatchObject({
      status: 404,
    });
  });

  it("TC41 the private bucket refuses a link without a valid token, and media-public never holds a chat image", async () => {
    const id = await conversation();
    const image = await chatImage(buyer, id);
    await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [image] });
    const page = (await read(seller.identity, id)).body as MessagePage;
    const link = page.items[0]?.attachments[0]?.preview?.url ?? "";
    const apiUrl = inject("stack").apiUrl;
    expect(
      (await fetch(`${apiUrl}/storage/v1/object/public/media-private/${image}/w600.webp`)).ok,
    ).toBe(false);
    const forged = new URL(link);
    forged.searchParams.set("token", `${forged.searchParams.get("token") ?? ""}x`);
    expect((await fetch(forged)).ok).toBe(false);
    const swapped = link.replace(`${image}/w600.webp`, `${image}/w1200.webp`);
    expect((await fetch(swapped)).ok).toBe(false);
    expect(
      await scalar(
        dbPool(),
        `select count(*)::int from storage.objects
          where bucket_id = 'media-public' and name like $1`,
        [`${image}/%`],
      ),
    ).toBe(0);
    expect(
      await scalar(
        dbPool(),
        `select count(*)::int from public.media_derivative d
           join public.media_asset a on a.id = d.media_id
          where a.purpose = 'chat' and d.visibility = 'public'`,
      ),
    ).toBe(0);
  });

  it("TC12 a third party reads no attachment and sends no image in another pair's conversation", async () => {
    const id = await conversation();
    const image = await chatImage(buyer, id);
    expect(
      await send(third.identity, id, { client_message_id: randomUUID(), media_ids: [image] }),
    ).toMatchObject({ status: 404 });
    expect(await read(third.identity, id)).toMatchObject({ status: 404 });
  });

  it("DEC91 d the inbox counts the last message's images", async () => {
    const id = await conversation();
    await send(buyer.identity, id, {
      client_message_id: randomUUID(),
      media_ids: [await chatImage(buyer, id), await chatImage(buyer, id)],
    });
    const inbox = await readMyConversations(
      ctx(seller.identity),
      inboxRequest(new URLSearchParams()),
    );
    const row = inbox.items.find((item) => item.id === id);
    expect(row).toMatchObject({
      last_message_preview: null,
      last_message_mine: false,
      last_message_image_count: 2,
    });
    await send(seller.identity, id, { client_message_id: randomUUID(), body: "وصلت" });
    const after = await readMyConversations(
      ctx(seller.identity),
      inboxRequest(new URLSearchParams()),
    );
    expect(after.items.find((item) => item.id === id)).toMatchObject({
      last_message_preview: "وصلت",
      last_message_image_count: 0,
    });
  });

  it("DEC91 f an image stays for the other party while the sender awaits deletion", async () => {
    const id = await conversation();
    const image = await chatImage(buyer, id);
    await send(buyer.identity, id, { client_message_id: randomUUID(), media_ids: [image] });
    await changeMember(
      buyer.id,
      "update public.account_control set deletion_requested_at = now() where user_id = $1",
    );
    try {
      const page = (await read(seller.identity, id)).body as MessagePage;
      expect(page.items[0]?.attachments[0]?.preview?.url).toContain(`${image}/w600.webp`);
      expect((await access(seller.identity, image, { conversation_id: id })).status).toBe(200);
    } finally {
      await changeMember(
        buyer.id,
        "update public.account_control set deletion_requested_at = null where user_id = $1",
      );
    }
  });

  describe("DEC77 read matrix", () => {
    async function asCaller(identity: Identity | null, sql: string, values: unknown[]) {
      return db
        .withActor(
          identity?.claims ?? null,
          trace(),
          async (tx) => (await tx.query(sql, values)).rows,
        )
        .catch((error: unknown) => (error as { code?: string }).code);
    }

    const ATTACHMENTS =
      "select media_id::text from app.conversation_attachments($1, array[$2]::uuid[])";
    const ACCESS = "select object_key from app.chat_media_access($1, $2)";

    async function sentImage(): Promise<{ id: string; message: string; image: string }> {
      const id = await conversation();
      const image = await chatImage(buyer, id);
      const sent = await send(buyer.identity, id, {
        client_message_id: randomUUID(),
        media_ids: [image],
      });
      return { id, message: (sent.body as { id: string }).id, image };
    }

    it("DEC77 app.conversation_attachments(): a third party reads no attachment of another pair's conversation", async () => {
      const { id, message, image } = await sentImage();
      expect(await asCaller(seller.identity, ATTACHMENTS, [id, message])).toEqual([
        { media_id: image },
      ]);
      expect(await asCaller(third.identity, ATTACHMENTS, [id, message])).toEqual([]);
    });

    it("DEC77 app.conversation_attachments(): a guest is UNAUTHENTICATED", async () => {
      expect(await asCaller(null, ATTACHMENTS, [randomUUID(), randomUUID()])).toBe(
        "UNAUTHENTICATED",
      );
    });

    it("DEC77 app.chat_media_access(): a third party reads no key of another pair's image", async () => {
      const { id, image } = await sentImage();
      expect(await asCaller(seller.identity, ACCESS, [image, id])).toEqual([
        { object_key: `${image}/w1200.webp` },
      ]);
      expect(await asCaller(third.identity, ACCESS, [image, id])).toEqual([]);
    });

    it("DEC77 app.chat_media_access(): a guest is UNAUTHENTICATED", async () => {
      expect(await asCaller(null, ACCESS, [randomUUID(), randomUUID()])).toBe("UNAUTHENTICATED");
    });
  });
});
