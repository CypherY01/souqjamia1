// Task 5.6 (plan/task-5.6.md, DEC94): meetup proposals, with the real server code
// (lib/meetups/meetups.ts, the listing actions) and the real database. FR37, FR38, FR39 without
// attendance (DEC47), FR42, BR10, BR14, BR34, DEC28, DEC39, DEC44, DEC94, RL08, API059, API060,
// TC16, TC46, TC47 (late cancellation only), DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { riyadhToUtc } from "@souq/domain";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  inboxRequest,
  readConversation,
  readMyConversations,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  messagesRequest,
  readMessages,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import { decideMeetup, proposeMeetup, type Meetup } from "../../apps/web/lib/meetups/meetups.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { listingRow, transitionOutcome } from "./_harness/listings.ts";
import { TEST_APP_SECRET, fixtureListing } from "./_harness/market.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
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
let third: Member;
let point: string;

const HOUR = 3_600_000;
const MINUTE = 60_000;

beforeAll(async () => {
  seller = await newMember("بائع لقاءات تجريبي");
  buyer = await newMember("مشتري لقاءات تجريبي");
  third = await newMember();
  point = await scalar<string>(
    dbPool(),
    "select id::text from public.meeting_point where is_active order by kind, display_order limit 1",
  );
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

beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL06:%' or scope like 'RL07:%' or scope like 'RL08:%'`,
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

async function onListing(priceMinor = 35_000): Promise<{ id: string; listing: string }> {
  const listing = await fixtureListing(seller.id, {
    title: "إعلان لقاءات تجريبي",
    priceMinor,
    negotiable: priceMinor > 0,
  });
  const started = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(buyer.identity),
  );
  return { id: started.conversation.id, listing };
}

function ahead(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

function proposeOutcome(
  identity: Identity | null,
  id: string,
  body: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Outcome> {
  return outcome(async () => {
    const request = new Request(`http://localhost:3000/api/conversations/${id}/meetups`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(body),
    });
    const result = await proposeMeetup(request, ctx(identity), id);
    return Response.json(result.meetup, { status: result.created ? 201 : 200 });
  });
}

async function propose(
  member: Member,
  id: string,
  extra: Record<string, unknown> = {},
): Promise<Meetup> {
  const result = await proposeOutcome(member.identity, id, {
    location_id: point,
    scheduled_at: ahead(3 * HOUR),
    timezone: "Asia/Riyadh",
    ...extra,
  });
  expect(result.status, JSON.stringify(result)).toBe(201);
  return result.body as Meetup;
}

function decide(
  identity: Identity | null,
  meetupId: string,
  body: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<Outcome> {
  return outcome(async () => {
    const request = new Request(`http://localhost:3000/api/meetups/${meetupId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(body),
    });
    return Response.json(await decideMeetup(request, ctx(identity), meetupId));
  });
}

async function meetupRow(id: string): Promise<{
  status: string;
  cancel_reason: string | null;
  late_cancel: boolean;
  version: number;
}> {
  const result = await dbPool().query<{
    status: string;
    cancel_reason: string | null;
    late_cancel: boolean;
    version: number;
  }>(
    `select status::text as status, cancel_reason::text as cancel_reason, late_cancel, version
       from public.meetup where id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error(`no meetup ${id}`);
  return row;
}

function notificationCount(recipient: string, key: string): Promise<string> {
  return scalar<string>(
    dbPool(),
    "select count(*)::text from public.notification where recipient_id = $1 and dedupe_key = $2",
    [recipient, key],
  );
}

/**
 * A meetup written as postgres with its card message, created `createdAgo` ms ago for a time
 * `atFromNow` ms from now (negative: past), in a state (TC47, the expiry, the reminder).
 */
async function fixtureMeetup(
  id: string,
  options: {
    createdAgo: number;
    atFromNow: number;
    status: "proposed" | "accepted";
    respondedAgo?: number;
  },
): Promise<string> {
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
    const created = new Date(Date.now() - options.createdAgo).toISOString();
    const message = await client.query<{ id: string }>(
      `insert into public.message (conversation_id, message_seq, sender_id, type,
                                   client_message_id, created_at)
       values ($1, $2, $3, 'meetup', gen_random_uuid(), $4) returning id`,
      [id, row.seq, row.buyer_id, created],
    );
    const inserted = await client.query<{ id: string }>(
      `insert into public.meetup (conversation_id, message_id, proposer_id, recipient_id,
                                  location_id, scheduled_at, status, responded_at, created_at)
       values ($1, $2, $3, $4, $5, $6, $7::public.meetup_status, $8, $9) returning id`,
      [
        id,
        message.rows[0]?.id,
        row.buyer_id,
        row.seller_id,
        point,
        new Date(Date.now() + options.atFromNow).toISOString(),
        options.status,
        options.status === "accepted"
          ? new Date(Date.now() - (options.respondedAgo ?? options.createdAgo / 2)).toISOString()
          : null,
        created,
      ],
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

describe("API059: proposing a meetup (FR37, FR38)", () => {
  it("either party proposes a meeting point or a short text; the card, the inbox and the notice", async () => {
    const { id } = await onListing();
    const byBuyer = await propose(buyer, id, { note: "  عند البوابة  " });
    expect(byBuyer).toMatchObject({
      conversation_id: id,
      proposer_id: buyer.id,
      recipient_id: seller.id,
      location: { id: point },
      place_text: null,
      timezone: "Asia/Riyadh",
      note: "عند البوابة",
      status: "proposed",
      cancel_reason: null,
      late_cancel: false,
      version: 1,
    });
    const bySeller = await propose(seller, id, {
      location_id: undefined,
      place_text: "  مدخل المكتبة العامة  ",
    });
    expect(bySeller).toMatchObject({
      proposer_id: seller.id,
      recipient_id: buyer.id,
      location: null,
      place_text: "مدخل المكتبة العامة",
    });
    const page = await readMessages(
      ctx(buyer.identity),
      id,
      messagesRequest(new URLSearchParams()),
    );
    const cards = page.items.filter((item) => item.type === "meetup");
    expect(cards.map((item) => item.meetup?.id)).toEqual([byBuyer.id, bySeller.id]);
    expect(cards.every((item) => item.body === null)).toBe(true);

    const inbox = await readMyConversations(
      ctx(buyer.identity),
      inboxRequest(new URLSearchParams()),
    );
    expect(inbox.items.find((item) => item.id === id)).toMatchObject({
      last_message_type: "meetup",
      last_message_preview: null,
    });
    expect(await notificationCount(seller.id, `meetup.proposed:${byBuyer.id}`)).toBe("1");
    expect(await notificationCount(buyer.id, `meetup.proposed:${bySeller.id}`)).toBe("1");
    // DEC94 f: the email job is queued for the optional group (sent only when it is on).
    expect(
      await scalar<string>(
        dbPool(),
        `select count(*)::text from app.job j
           join public.notification n on n.id = (j.payload ->> 'notification_id')::uuid
          where j.kind = 'email.send' and n.dedupe_key = $1`,
        [`meetup.proposed:${byBuyer.id}`],
      ),
    ).toBe("1");
    // RL08: counted in the offers' buckets.
    expect(
      Number(
        await scalar<string>(
          dbPool(),
          `select coalesce(sum(count), 0)::text from app.rate_limit_bucket
            where scope = 'RL08:conversation_hour' and key_hash = sha256(convert_to($1::text, 'UTF8'))`,
          [id],
        ),
      ),
    ).toBe(2);
  });

  it("TC46 Meeting 29 minutes ahead, the 30 day limit and midnight", async () => {
    const { id } = await onListing();
    const soon = await proposeOutcome(buyer.identity, id, {
      location_id: point,
      scheduled_at: ahead(29 * MINUTE),
      timezone: "Asia/Riyadh",
    });
    expect(soon.fieldErrors).toEqual([{ field: "scheduled_at", code: "too_soon" }]);
    const late = await proposeOutcome(buyer.identity, id, {
      location_id: point,
      scheduled_at: ahead(30 * 24 * HOUR + HOUR),
      timezone: "Asia/Riyadh",
    });
    expect(late.fieldErrors).toEqual([{ field: "scheduled_at", code: "too_late" }]);
    expect((await propose(buyer, id, { scheduled_at: ahead(31 * MINUTE) })).status).toBe(
      "proposed",
    );
    // Midnight in Riyadh is 21:00 UTC of the day before.
    const day = new Date(Date.now() + 3 * 24 * HOUR + 3 * HOUR).toISOString().slice(0, 10);
    const midnight = riyadhToUtc(day, "00:00");
    const atMidnight = await propose(buyer, id, { scheduled_at: midnight?.toISOString() });
    expect(atMidnight.scheduled_at).toBe(midnight?.toISOString());
    expect(atMidnight.scheduled_at.slice(11, 16)).toBe("21:00");
  });

  it("TC16 Past meeting time, midnight boundary and timezone differences", async () => {
    const { id } = await onListing();
    const past = await proposeOutcome(buyer.identity, id, {
      location_id: point,
      scheduled_at: ahead(-HOUR),
      timezone: "Asia/Riyadh",
    });
    expect(past.fieldErrors).toEqual([{ field: "scheduled_at", code: "too_soon" }]);
    const zone = await proposeOutcome(buyer.identity, id, {
      location_id: point,
      scheduled_at: ahead(3 * HOUR),
      timezone: "UTC",
    });
    expect(zone.status).toBe(422);
  });

  it("DEC44: a point and a text together, or neither, are refused; an inactive point too", async () => {
    const { id } = await onListing();
    const both = await proposeOutcome(buyer.identity, id, {
      location_id: point,
      place_text: "مكان آخر",
      scheduled_at: ahead(3 * HOUR),
      timezone: "Asia/Riyadh",
    });
    expect(both.fieldErrors).toEqual([{ field: "location_id", code: "one_of" }]);
    const neither = await proposeOutcome(buyer.identity, id, {
      scheduled_at: ahead(3 * HOUR),
      timezone: "Asia/Riyadh",
    });
    expect(neither.fieldErrors).toEqual([{ field: "location_id", code: "one_of" }]);
    const twoLines = await proposeOutcome(buyer.identity, id, {
      place_text: "سطر\nثانٍ",
      scheduled_at: ahead(3 * HOUR),
      timezone: "Asia/Riyadh",
    });
    expect(twoLines.fieldErrors).toEqual([{ field: "place_text", code: "invalid_format" }]);
    // A deactivated seed row, restored after (reference-data.test.ts counts the seed rows).
    await dbPool().query("update public.meeting_point set is_active = false where id = $1", [
      point,
    ]);
    try {
      const inactive = await proposeOutcome(buyer.identity, id, {
        location_id: point,
        scheduled_at: ahead(3 * HOUR),
        timezone: "Asia/Riyadh",
      });
      expect(inactive.fieldErrors).toEqual([{ field: "location_id", code: "not_found" }]);
    } finally {
      await dbPool().query("update public.meeting_point set is_active = true where id = $1", [
        point,
      ]);
    }
    // The database refuses two places whatever the server sends.
    const direct = await db
      .withActor(buyer.identity.claims, trace(), (tx) =>
        tx.query("select * from app.propose_meetup($1, $2, $3::jsonb)", [
          id,
          randomUUID(),
          JSON.stringify({
            location_id: point,
            place_text: "x",
            scheduled_at: ahead(3 * HOUR),
            timezone: "Asia/Riyadh",
          }),
        ]),
      )
      .catch((error: unknown) => (error as { code?: string }).code);
    expect(direct).toBe("VALIDATION_FAILED");
  });

  it("DEC94 i: the same Idempotency-Key returns the saved proposal; another body is 409", async () => {
    const { id } = await onListing();
    const key = randomUUID();
    const body = { location_id: point, scheduled_at: ahead(3 * HOUR), timezone: "Asia/Riyadh" };
    const first = await proposeOutcome(buyer.identity, id, body, key);
    expect(first.status).toBe(201);
    const again = await proposeOutcome(buyer.identity, id, body, key);
    expect(again.status).toBe(200);
    expect((again.body as Meetup).id).toBe((first.body as Meetup).id);
    const other = await proposeOutcome(buyer.identity, id, { ...body, note: "أخرى" }, key);
    expect(other).toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
  });

  it("FR42: a closed context refuses a proposal; a free listing accepts it (BR08)", async () => {
    const free = await onListing(0);
    expect((await propose(buyer, free.id)).status).toBe("proposed");
    const sold = await onListing();
    await dbPool().query(
      "update public.listing set status = 'sold', sold_at = now() where id = $1",
      [sold.listing],
    );
    expect(
      await proposeOutcome(buyer.identity, sold.id, {
        location_id: point,
        scheduled_at: ahead(3 * HOUR),
        timezone: "Asia/Riyadh",
      }),
    ).toMatchObject({ code: "CONTEXT_CLOSED" });
    expect(
      await proposeOutcome(third.identity, sold.id, {
        location_id: point,
        scheduled_at: ahead(3 * HOUR),
        timezone: "Asia/Riyadh",
      }),
    ).toMatchObject({ status: 404 });
  });

  it("DEC94 e: the fifth future meetup is LIMIT_REACHED; a reschedule replaces one (DEC94 d)", async () => {
    const { id } = await onListing();
    const first = await propose(buyer, id, { scheduled_at: ahead(2 * HOUR) });
    for (let n = 0; n < 3; n += 1)
      await propose(buyer, id, { scheduled_at: ahead((3 + n) * HOUR) });
    expect(
      await proposeOutcome(buyer.identity, id, {
        location_id: point,
        scheduled_at: ahead(8 * HOUR),
        timezone: "Asia/Riyadh",
      }),
    ).toMatchObject({ code: "LIMIT_REACHED" });
    const detail = await readConversation(ctx(buyer.identity), id);
    expect(detail.capabilities.disabled_reasons.meetup).toBe("meetup_limit_reached");
    // The seller reschedules the buyer's first proposal: it is cancelled by the recipient.
    const replacement = await propose(seller, id, {
      scheduled_at: ahead(9 * HOUR),
      replaces_id: first.id,
    });
    expect(replacement.replaces_id).toBe(first.id);
    expect(await meetupRow(first.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "by_recipient",
      late_cancel: false,
    });
  });
});

describe("API060: deciding and cancelling (FR39, BR34)", () => {
  it("only the recipient accepts or rejects; either party cancels; a third party is 404", async () => {
    const { id } = await onListing();
    const sent = await propose(buyer, id);
    expect(
      await decide(buyer.identity, sent.id, { action: "accept", expected_version: 1 }),
    ).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(
      await decide(third.identity, sent.id, { action: "accept", expected_version: 1 }),
    ).toMatchObject({ status: 404 });
    const accepted = await decide(seller.identity, sent.id, {
      action: "accept",
      expected_version: 1,
    });
    expect(accepted.status).toBe(200);
    expect((accepted.body as Meetup).status).toBe("accepted");
    expect(await notificationCount(buyer.id, `meetup.accepted:${sent.id}`)).toBe("1");
    // A stale version is 409.
    expect(
      await decide(buyer.identity, sent.id, { action: "cancel", expected_version: 1 }),
    ).toMatchObject({ status: 409, code: "STATE_CONFLICT" });
    const cancelled = await decide(buyer.identity, sent.id, {
      action: "cancel",
      expected_version: 2,
    });
    expect(cancelled.body).toMatchObject({
      status: "cancelled",
      cancel_reason: "by_proposer",
      late_cancel: false,
    });
    expect(await notificationCount(seller.id, `meetup.cancelled:${sent.id}`)).toBe("1");

    const second = await propose(buyer, id);
    expect(
      (await decide(seller.identity, second.id, { action: "reject", expected_version: 1 })).status,
    ).toBe(200);
    expect(await notificationCount(buyer.id, `meetup.rejected:${second.id}`)).toBe("1");
  });

  it("TC47 Late cancellation and attendance declarations (late cancellation only, DEC47)", async () => {
    const { id } = await onListing();
    const soon = await fixtureMeetup(id, {
      createdAgo: 24 * HOUR,
      atFromNow: 30 * MINUTE,
      status: "accepted",
    });
    const cancelSoon = await decide(seller.identity, soon, {
      action: "cancel",
      expected_version: 1,
    });
    expect(cancelSoon.body).toMatchObject({ cancel_reason: "by_recipient", late_cancel: true });
    const past = await fixtureMeetup(id, {
      createdAgo: 2 * 24 * HOUR,
      atFromNow: -23 * HOUR,
      status: "accepted",
    });
    expect(
      (await decide(buyer.identity, past, { action: "cancel", expected_version: 1 })).body,
    ).toMatchObject({ late_cancel: true, status: "cancelled" });
    const tooLate = await fixtureMeetup(id, {
      createdAgo: 3 * 24 * HOUR,
      atFromNow: -25 * HOUR,
      status: "accepted",
    });
    expect(
      await decide(buyer.identity, tooLate, { action: "cancel", expected_version: 1 }),
    ).toMatchObject({ status: 409, code: "STATE_CONFLICT" });
    expect((await meetupRow(tooLate)).status).toBe("accepted");
  });

  it("DEC94 b: an unanswered proposal past its time is expired; meetup.expire writes it", async () => {
    const { id } = await onListing();
    const past = await fixtureMeetup(id, {
      createdAgo: 2 * HOUR,
      atFromNow: -HOUR,
      status: "proposed",
    });
    expect(
      await decide(seller.identity, past, { action: "accept", expected_version: 1 }),
    ).toMatchObject({
      status: 409,
      code: "STATE_CONFLICT",
    });
    const page = await readMessages(
      ctx(buyer.identity),
      id,
      messagesRequest(new URLSearchParams()),
    );
    expect(page.items.find((item) => item.meetup?.id === past)?.meetup?.status).toBe("expired");
    expect(
      await scalar<number>(dbPool(), "select app.expire_meetups(1000)"),
    ).toBeGreaterThanOrEqual(1);
    expect((await meetupRow(past)).status).toBe("expired");
    expect(await scalar<number>(dbPool(), "select app.expire_meetups(1000)")).toBe(0);
  });
});

describe("DEC94 h, DEC39: closures and restrictions", () => {
  it("a sale cancels the unanswered proposals (context_closed) and keeps the accepted meeting", async () => {
    const { id, listing } = await onListing();
    const proposed = await propose(buyer, id);
    const accepted = await propose(buyer, id, { scheduled_at: ahead(5 * HOUR) });
    await decide(seller.identity, accepted.id, { action: "accept", expected_version: 1 });
    const version = Number((await listingRow(listing)).version);
    expect(
      (
        await transitionOutcome(db, seller.identity, listing, {
          action: "mark_sold",
          expected_version: version,
        })
      ).status,
    ).toBe(200);
    expect(await meetupRow(proposed.id)).toMatchObject({
      status: "cancelled",
      cancel_reason: "context_closed",
    });
    expect((await meetupRow(accepted.id)).status).toBe("accepted");
    // Both parties are told of the automatic cancellation.
    expect(await notificationCount(buyer.id, `meetup.cancelled:${proposed.id}`)).toBe("1");
    expect(await notificationCount(seller.id, `meetup.cancelled:${proposed.id}`)).toBe("1");
    // The accepted meeting keeps its cancellation right.
    expect(
      (await decide(buyer.identity, accepted.id, { action: "cancel", expected_version: 2 })).status,
    ).toBe(200);
  });

  it("DEC39: an account restriction cancels its proposed and future accepted meetups", async () => {
    const { id } = await onListing();
    const proposed = await propose(buyer, id);
    const accepted = await propose(seller, id, { scheduled_at: ahead(6 * HOUR) });
    await decide(buyer.identity, accepted.id, { action: "accept", expected_version: 1 });
    const pastAccepted = await fixtureMeetup(id, {
      createdAgo: 2 * 24 * HOUR,
      atFromNow: -HOUR,
      status: "accepted",
    });
    const cancelled = await scalar<number>(
      dbPool(),
      "select app.cancel_pending_for_account($1, 'account_restricted')",
      [buyer.id],
    );
    expect(cancelled).toBeGreaterThanOrEqual(2);
    for (const one of [proposed.id, accepted.id]) {
      expect(await meetupRow(one)).toMatchObject({
        status: "cancelled",
        cancel_reason: "account_restricted",
      });
    }
    expect((await meetupRow(pastAccepted)).status).toBe("accepted");
    expect(await notificationCount(seller.id, `meetup.cancelled:${proposed.id}`)).toBe("1");
  });
});

describe("DEC94 g: the two-hour reminder", () => {
  it("reaches both parties once, only when accepted before the two hours", async () => {
    const { id } = await onListing();
    const early = await fixtureMeetup(id, {
      createdAgo: 24 * HOUR,
      atFromNow: 110 * MINUTE,
      status: "accepted",
      respondedAgo: HOUR,
    });
    const lateAccepted = await fixtureMeetup(id, {
      createdAgo: 24 * HOUR,
      atFromNow: 100 * MINUTE,
      status: "accepted",
      respondedAgo: MINUTE,
    });
    await scalar<number>(dbPool(), "select app.meetup_reminders(1000)");
    expect(await notificationCount(buyer.id, `meetup.reminder:${early}`)).toBe("1");
    expect(await notificationCount(seller.id, `meetup.reminder:${early}`)).toBe("1");
    expect(await notificationCount(buyer.id, `meetup.reminder:${lateAccepted}`)).toBe("0");
    await scalar<number>(dbPool(), "select app.meetup_reminders(1000)");
    expect(await notificationCount(buyer.id, `meetup.reminder:${early}`)).toBe("1");
  });
});

describe("privacy: events carry no place, time or note", () => {
  it("meetup.changed has the contract's fields only", async () => {
    const { id } = await onListing();
    const sent = await propose(buyer, id, {
      location_id: undefined,
      place_text: "مكان سري للاختبار",
      note: "ملاحظة",
    });
    await decide(seller.identity, sent.id, { action: "accept", expected_version: 1 });
    const events = await dbPool().query<{ payload: Record<string, unknown> }>(
      `select payload from realtime.messages where topic = $1 and event = 'meetup.changed'`,
      [`conversation:${id}`],
    );
    expect(events.rows.length).toBeGreaterThanOrEqual(2);
    for (const { payload } of events.rows) {
      expect(Object.keys(payload).sort()).toEqual(
        ["conversation_id", "id", "meetup_id", "status", "type", "v", "version"].sort(),
      );
      expect(JSON.stringify(payload)).not.toContain("مكان سري");
    }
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

  const CARDS = "select meetup_id::text from app.conversation_meetups($1, array[$2]::uuid[])";
  const DETAIL = "select meetup_id::text from app.meetup_detail($1)";

  it("DEC77 app.conversation_meetups(): a third party reads no meetup of another pair's conversation", async () => {
    const { id } = await onListing();
    const sent = await propose(buyer, id);
    expect(await asCaller(seller.identity, CARDS, [id, sent.message_id])).toEqual([
      { meetup_id: sent.id },
    ]);
    expect(await asCaller(third.identity, CARDS, [id, sent.message_id])).toEqual([]);
  });

  it("DEC77 app.conversation_meetups(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, CARDS, [randomUUID(), randomUUID()])).toBe("UNAUTHENTICATED");
  });

  it("DEC77 app.meetup_detail(): a third party reads no meetup of another pair", async () => {
    const { id } = await onListing();
    const sent = await propose(buyer, id);
    expect(await asCaller(seller.identity, DETAIL, [sent.id])).toEqual([{ meetup_id: sent.id }]);
    expect(await asCaller(third.identity, DETAIL, [sent.id])).toEqual([]);
  });

  it("DEC77 app.meetup_detail(): a guest is UNAUTHENTICATED", async () => {
    expect(await asCaller(null, DETAIL, [randomUUID()])).toBe("UNAUTHENTICATED");
  });
});
