// Task 8.1 (plan/task-8.1.md, DEC119): the retention periods, with the real functions and the real
// worker jobs. NFR15, RET03 to RET08, RET11, RET12, DEC91, DEC108, TC83, DEC71.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  readConversation,
  readMyConversations,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import {
  readMessages,
  sendMessage,
  type MessagesContext,
} from "../../apps/web/lib/conversations/messages.ts";
import { changeDeal, createDeal, readDeal, type Deal } from "../../apps/web/lib/deals/deals.ts";
import { createReport } from "../../apps/web/lib/reports/reports.ts";
import { createReview } from "../../apps/web/lib/reviews/reviews.ts";
import { jsonRequest, outcome, type Outcome } from "./_harness/auth-flow.ts";
import { setClock } from "./_harness/clock.ts";
import { closeDb, dbError, dbPool, rolledBack, scalar } from "./_harness/db.ts";
import { TEST_APP_SECRET, fixtureListing, publicListing } from "./_harness/market.ts";
import { DAY, dueAt, retention, runRetentionJob } from "./_harness/retention.ts";
import { actAs, memberClaims } from "./_harness/roles.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { closeWantedOf, fixtureWanted } from "./_harness/wanted.ts";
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

beforeAll(async () => {
  [seller, buyer, third] = await Promise.all([
    newMember("بائع مدد تجريبي"),
    newMember("مشتري مدد تجريبي"),
    newMember(),
  ]);
});

afterAll(async () => {
  await dbPool().query(
    `update public.listing
        set previous_status = status, status = 'archived', archive_reason = 'owner',
            archived_at = now()
      where seller_id = any($1::uuid[]) and status <> 'archived'`,
    [members],
  );
  await closeWantedOf(members);
  await db.end();
  await closeDb();
});

beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL06:%' or scope like 'RL07:%' or scope like 'DEC106:%'`,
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

const at = (base: Date, days: number, ms = 0) => new Date(base.getTime() + days * DAY + ms);

function listingOf(overrides: Record<string, unknown> = {}): Promise<string> {
  return fixtureListing(seller.id, {
    title: "إعلان مدد تجريبي",
    priceMinor: 20_000,
    ...overrides,
  });
}

async function start(listing: string): Promise<{ id: string; created: boolean }> {
  const started = await startConversation(
    jsonRequest("/api/conversations", { listing_id: listing }),
    ctx(buyer.identity),
  );
  return { id: started.conversation.id, created: started.created };
}

async function say(id: string, body: string, from: Member = buyer): Promise<void> {
  await sendMessage(
    jsonRequest(`/api/conversations/${id}/messages`, { client_message_id: randomUUID(), body }),
    ctx(from.identity),
    id,
  );
}

function keyed(path: string, body: unknown): Request {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify(body),
  });
}

async function completedDeal(conversation: string): Promise<Deal> {
  const { deal } = await createDeal(
    keyed("/api/deals", { conversation_id: conversation }),
    ctx(seller.identity),
  );
  return changeDeal(
    jsonRequest(`/api/deals/${deal.id}/confirm`, { expected_version: deal.version }),
    ctx(buyer.identity),
    deal.id,
    "confirm",
  );
}

const exists = (table: string, id: string) =>
  scalar<boolean>(dbPool(), `select exists (select 1 from public.${table} where id = $1)`, [id]);

const read = (id: string, who: Member): Promise<Outcome> =>
  outcome(async () => Response.json(await readConversation(ctx(who.identity), id)));

async function inbox(who: Member): Promise<string[]> {
  const page = await readMyConversations(ctx(who.identity), {
    q: null,
    otherId: null,
    cursor: null,
    limit: 50,
  });
  return page.items.map((item) => item.id);
}

/** Commits the purge of this one conversation, as retention.purge does under its lock. */
async function purgeConversation(id: string): Promise<void> {
  await dbPool().query("select app.purge_conversation($1, app.app_now())", [id]);
}

describe("RET04 conversations: 365 days after the last message (DEC119 a and d)", () => {
  it("DEC119 a conversation is due at 365 days after its last message, not before", async () => {
    const { id } = await start(await listingOf());
    await say(id, "رسالة تجريبية");
    const last = await scalar<Date>(
      dbPool(),
      "select last_activity_at from public.conversation where id = $1",
      [id],
    );
    expect(await dueAt("due_conversations", id, at(last, 364))).toBe(false);
    expect(await dueAt("due_conversations", id, at(last, 365, -1))).toBe(false);
    expect(await dueAt("due_conversations", id, at(last, 365, 1))).toBe(true);
  });

  it("DEC119 a conversation without any message is deleted 365 days after its creation", async () => {
    const { id } = await start(await listingOf());
    const created = await scalar<Date>(
      dbPool(),
      "select created_at from public.conversation where id = $1 and last_seq = 0",
      [id],
    );
    expect(await dueAt("due_conversations", id, at(created, 365, -1))).toBe(false);
    expect(await dueAt("due_conversations", id, at(created, 365, 1))).toBe(true);
    await rolledBack(async (client) => {
      await setClock(client, at(created, 365, 1));
      const run = await retention(client, "conversations", 10_000, true);
      expect(run.over_limit).toBe(false);
      expect(
        await scalar(client, "select count(*)::int from public.conversation where id = $1", [id]),
      ).toBe(0);
      expect(
        await scalar(
          client,
          "select count(*)::int from public.conversation_member where conversation_id = $1",
          [id],
        ),
      ).toBe(0);
      // The deferred check of a conversation's two members passes.
      await client.query("set constraints all immediate");
    });
  });

  it("DEC91 the images of the messages leave with them, a report's evidence does not", async () => {
    const { id } = await start(await listingOf());
    await say(id, "قبل الصورة");
    await rolledBack(async (client) => {
      const media = [randomUUID(), randomUUID()];
      for (const mediaId of media) {
        await client.query(
          `insert into public.media_asset
             (id, owner_id, purpose, context_id, quarantine_key, status, bytes, mime, width, height,
              checksum_sha256, upload_expires_at, processed_at, raw_removed_at)
           values ($1, $2, 'chat', $3, replace($1::uuid::text, '-', ''), 'ready', 10, 'image/png', 5, 5,
                   sha256('x'), now(), now(), now())`,
          [mediaId, buyer.id, id],
        );
      }
      const report = await scalar<string>(
        client,
        `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason)
         values ($1, 'conversation', $2, $3, 'spam') returning id::text`,
        [seller.id, id, buyer.id],
      );
      await client.query(
        `insert into public.report_evidence (report_id, position, captured_at, content, media_ids)
         values ($1, 1, now(), '{}', array[$2::uuid])`,
        [report, media[1]],
      );
      await client.query("select app.purge_conversation($1, app.app_now())", [id]);
      await setClock(client, new Date(Date.now() + 60_000));
      await client.query("select * from app.media_cleanup_claim(500)");
      const { rows } = await client.query<{ id: string; status: string }>(
        "select id::text, status::text from public.media_asset where id = any($1::uuid[])",
        [media],
      );
      expect(new Map(rows.map((row) => [row.id, row.status]))).toEqual(
        new Map([
          [media[0], "deleted"],
          [media[1], "ready"],
        ]),
      );
    });
  });

  it("DEC119 d a deal keeps an emptied row: no inbox, no link, and the deal page stays", async () => {
    const { id } = await start(await listingOf());
    await say(id, "نص سيُحذف");
    const deal = await completedDeal(id);
    expect(deal.conversation_available).toBe(true);
    await purgeConversation(id);

    expect(
      await scalar(
        dbPool(),
        `select array_agg(type::text) from public.message where conversation_id = $1`,
        [id],
      ),
    ).toEqual(["deal"]);
    for (const who of [seller, buyer]) {
      expect((await read(id, who)).status).toBe(404);
      expect(await inbox(who)).not.toContain(id);
      const after = await readDeal(ctx(who.identity), deal.id);
      expect(after.conversation_available).toBe(false);
      expect(after.context.title).toBe("إعلان مدد تجريبي");
    }
    const messages = await outcome(async () =>
      Response.json(
        await readMessages(ctx(buyer.identity), id, {
          before: null,
          after: null,
          limit: 50,
        } as never),
      ),
    );
    expect(messages.status).toBe(404);
    const send = await outcome(async () => {
      await say(id, "لا تصل");
      return Response.json({});
    });
    expect(send.status).toBe(404);
    const denied = await outcome(async () =>
      Response.json(await readDeal(ctx(third.identity), deal.id)),
    );
    expect(denied.status).toBe(404);
  });

  it("DEC119 d the two write again on the same item: the same row, without the old messages", async () => {
    const wanted = await fixtureWanted(buyer.id);
    const contact = () =>
      startConversation(
        jsonRequest("/api/conversations", { wanted_id: wanted }),
        ctx(seller.identity),
      );
    const first = await contact();
    const id = first.conversation.id;
    await say(id, "رسالة قديمة", seller);
    // A cancelled deal keeps the row and leaves the request open.
    const { deal } = await createDeal(
      keyed("/api/deals", { conversation_id: id }),
      ctx(seller.identity),
    );
    await changeDeal(
      jsonRequest(`/api/deals/${deal.id}/cancel`, { expected_version: deal.version }),
      ctx(buyer.identity),
      deal.id,
      "cancel",
    );
    await purgeConversation(id);

    const again = await contact();
    expect(again.created).toBe(true);
    expect(again.conversation.id).toBe(id);
    await say(id, "رسالة جديدة", seller);
    const bodies = await scalar<string[]>(
      dbPool(),
      `select array_agg(body order by message_seq) from public.message
        where conversation_id = $1 and body is not null`,
      [id],
    );
    expect(bodies).toEqual(["رسالة جديدة"]);
    expect(await inbox(buyer)).toContain(id);
    expect((await readDeal(ctx(buyer.identity), deal.id)).conversation_available).toBe(true);
    expect((await contact()).created).toBe(false);
  });

  it("DEC119 d an emptied row is not used again on a closed item or by a blocked member", async () => {
    const listing = await listingOf();
    const { id } = await start(listing);
    await say(id, "رسالة");
    const { deal } = await createDeal(
      keyed("/api/deals", { conversation_id: id }),
      ctx(seller.identity),
    );
    await changeDeal(
      jsonRequest(`/api/deals/${deal.id}/cancel`, { expected_version: deal.version }),
      ctx(buyer.identity),
      deal.id,
      "cancel",
    );
    await purgeConversation(id);
    const again = () =>
      outcome(async () => {
        await start(listing);
        return Response.json({});
      });
    await dbPool().query("insert into public.block (blocker_id, blocked_id) values ($1, $2)", [
      seller.id,
      buyer.id,
    ]);
    try {
      expect((await again()).status).toBe(422);
    } finally {
      await dbPool().query("delete from public.block where blocker_id = $1", [seller.id]);
    }
    await dbPool().query(
      "update public.listing set status = 'sold', sold_at = now() where id = $1",
      [listing],
    );
    expect((await again()).status).toBe(422);
  });
});

describe("RET03 listings and requests (DEC119 b and c)", () => {
  it("a sold listing is archived by the site at 180 days, and its public images are removed", async () => {
    const id = await listingOf({ status: "sold", publicImages: true });
    const sold = await scalar<Date>(dbPool(), "select sold_at from public.listing where id = $1", [
      id,
    ]);
    expect(await dueAt("due_sold", id, at(sold, 179))).toBe(false);
    expect(await dueAt("due_sold", id, at(sold, 180, 1))).toBe(true);
    await rolledBack(async (client) => {
      await setClock(client, at(sold, 180, 1));
      await retention(client, "sold", 10_000, true);
      const { rows } = await client.query(
        "select status, previous_status, archive_reason, version from public.listing where id = $1",
        [id],
      );
      expect(rows[0]).toEqual({
        status: "archived",
        previous_status: "sold",
        archive_reason: "sold_auto",
        version: 2,
      });
      expect(
        await scalar(client, "select count(*)::int from app.job where dedupe_key = $1", [
          `media.publish:${id}:2`,
        ]),
      ).toBe(1);
      expect(
        await scalar(client, "select count(*)::int from app.media_unpublish_files($1, null)", [id]),
      ).toBe(3);
    });
  });

  it("an archived listing nobody wrote about is deleted at 365 days, with its images and favorites", async () => {
    const id = await listingOf({ status: "archived" });
    const archived = await scalar<Date>(
      dbPool(),
      "select archived_at from public.listing where id = $1",
      [id],
    );
    expect(await dueAt("due_listings", id, at(archived, 364))).toBe(false);
    expect(await dueAt("due_listings", id, at(archived, 365, 1))).toBe(true);
    await rolledBack(async (client) => {
      const media = await scalar<string>(
        client,
        "select media_id::text from public.listing_image where listing_id = $1",
        [id],
      );
      await client.query("insert into public.favorite (user_id, listing_id) values ($1, $2)", [
        buyer.id,
        id,
      ]);
      await setClock(client, at(archived, 365, 1));
      await retention(client, "contents", 10_000, true);
      expect(
        await scalar(client, "select count(*)::int from public.listing where id = $1", [id]),
      ).toBe(0);
      expect(
        await scalar(client, "select count(*)::int from public.favorite where listing_id = $1", [
          id,
        ]),
      ).toBe(0);
      expect(
        await scalar(
          client,
          "select expires_at = app.app_now() and detached_at is not null from public.media_asset where id = $1",
          [media],
        ),
      ).toBe(true);
    });
  });

  it("DEC119 c the title and price stay in the conversation, and the erased listing in no list", async () => {
    const id = await listingOf();
    const { id: conversation } = await start(id);
    await say(conversation, "رسالة");
    await dbPool().query(
      `update public.listing set status = 'archived', previous_status = 'active',
              archive_reason = 'owner', archived_at = now() where id = $1`,
      [id],
    );
    await dbPool().query("select app.erase_listing($1, app.app_now())", [id]);
    const { rows } = await dbPool().query(
      `select title, description, price_minor, content_erased_at is not null as erased,
              (select count(*)::int from public.listing_image i where i.listing_id = l.id) as images
         from public.listing l where id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({
      title: "إعلان محذوف",
      description: "حذف محتوى هذا الإعلان",
      price_minor: 0,
      erased: true,
      images: 0,
    });
    const view = await readConversation(ctx(buyer.identity), conversation);
    expect(view.context).toMatchObject({
      title: "إعلان مدد تجريبي",
      price_minor: 20_000,
      thumbnail: null,
      available: false,
    });
    await rolledBack(async (client) => {
      await actAs(client, "souq_web", JSON.stringify(seller.identity.claims));
      expect(
        await scalar(
          client,
          "select count(*)::int from app.my_listings('archived', null, null, 50) where listing_id = $1",
          [id],
        ),
      ).toBe(0);
      expect(await scalar(client, "select count(*)::int from app.owner_listing($1)", [id])).toBe(0);
    });
    expect(await publicListing(db, id)).toBeNull();
    // Erased and still needed: not due again. Once its conversation is gone, the row goes too.
    expect(await dueAt("due_listings", id, new Date(Date.now() + 400 * DAY))).toBe(false);
    await purgeConversation(conversation);
    expect(await dueAt("due_listings", id, new Date())).toBe(true);
  });

  it("DEC119 c an erased request keeps its row for its conversation, and leaves its owner's list", async () => {
    const id = await fixtureWanted(buyer.id, {
      status: "active",
      budgetMinor: 5_000,
      urgent: true,
    });
    const { conversation } = await startConversation(
      jsonRequest("/api/conversations", { wanted_id: id }),
      ctx(seller.identity),
    );
    await dbPool().query(
      `update public.wanted_request set status = 'closed', closed_reason = 'owner',
              closed_at = now(), first_closed_at = now() where id = $1`,
      [id],
    );
    await dbPool().query("select app.erase_wanted($1, app.app_now())", [id]);
    const { rows } = await dbPool().query(
      `select title, description, budget_minor, urgent, content_erased_at is not null as erased,
              app.public_wanted_visible(id) as visible
         from public.wanted_request where id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({
      title: "طلب محذوف",
      description: "حذف محتوى هذا الطلب",
      budget_minor: null,
      urgent: false,
      erased: true,
      visible: false,
    });
    const view = await readConversation(ctx(seller.identity), conversation.id);
    expect(view.context).toMatchObject({ title: "طلب شراء تجريبي", budget_minor: 5_000 });
    await rolledBack(async (client) => {
      await actAs(client, "souq_web", JSON.stringify(buyer.identity.claims));
      expect(await scalar(client, "select count(*)::int from app.owner_wanted($1)", [id])).toBe(0);
    });
  });

  it("a closed request is deleted at 365 days, and an active one never", async () => {
    const closed = await fixtureWanted(buyer.id, { status: "closed" });
    const active = await fixtureWanted(buyer.id);
    const closedAt = await scalar<Date>(
      dbPool(),
      "select closed_at from public.wanted_request where id = $1",
      [closed],
    );
    expect(await dueAt("due_wanted", closed, at(closedAt, 364))).toBe(false);
    expect(await dueAt("due_wanted", closed, at(closedAt, 365, 1))).toBe(true);
    expect(await dueAt("due_wanted", active, at(closedAt, 4000))).toBe(false);
    await rolledBack(async (client) => {
      await setClock(client, at(closedAt, 365, 1));
      await retention(client, "contents", 10_000, true);
      expect(
        await scalar(client, "select count(*)::int from public.wanted_request where id = $1", [
          closed,
        ]),
      ).toBe(0);
    });
  });
});

describe("RET11 deals and reviews: 730 days", () => {
  it("TC83 the deal, its message and its reviews are deleted, and the average follows", async () => {
    const rated = seller;
    const { id } = await start(await listingOf());
    const deal = await completedDeal(id);
    await createReview(
      keyed(`/api/deals/${deal.id}/reviews`, { rating: 5, comment: "تقييم سيُحذف" }),
      ctx(buyer.identity),
      deal.id,
    );
    await createReview(
      keyed(`/api/deals/${deal.id}/reviews`, { rating: 4 }),
      ctx(seller.identity),
      deal.id,
    );
    const ratings =
      "select count(*)::int from app.member_ratings(array[$1::uuid]) r where r.rating_count > 0";
    expect(await scalar(dbPool(), ratings, [rated.id])).toBe(1);
    const done = new Date(deal.completed_at ?? "");
    expect(await dueAt("due_deals", deal.id, at(done, 729))).toBe(false);
    expect(await dueAt("due_deals", deal.id, at(done, 730, 1000))).toBe(true);

    await rolledBack(async (client) => {
      // The guard of the reviews refuses a deletion before its date, whatever the setting.
      await client.query("select set_config('app.retention_purge', 'on', true)");
      expect(
        await dbError(client, `delete from public.review where deal_id = '${deal.id}'`),
      ).toMatchObject({ code: "23514" });
    });
    await rolledBack(async (client) => {
      await setClock(client, at(done, 730, 1000));
      // The conversation's own period ended long before.
      await retention(client, "conversations", 10_000, true);
      expect(
        await scalar(
          client,
          "select archived_at is not null from public.conversation where id = $1",
          [id],
        ),
      ).toBe(true);
      await retention(client, "deals", 10_000, true);
      for (const [table, column, value] of [
        ["review", "deal_id", deal.id],
        ["deal", "id", deal.id],
        ["message", "conversation_id", id],
        ["conversation", "id", id],
      ]) {
        expect(
          await scalar(
            client,
            `select count(*)::int from public.${String(table)} where ${String(column)} = $1`,
            [value],
          ),
          table,
        ).toBe(0);
      }
      expect(await scalar(client, ratings, [rated.id])).toBe(0);
      await client.query("set constraints all immediate");
    });
  });
});

describe("RET05 reports, decisions and notifications", () => {
  async function newReport(): Promise<string> {
    const listing = await listingOf();
    const result = await createReport(
      keyed("/api/reports", { target_type: "listing", target_id: listing, reason: "fraud" }),
      ctx(third.identity),
    );
    return result.receipt.id;
  }

  it("a closed report leaves at 365 days with its evidence; an open one never", async () => {
    await dbPool().query("delete from app.rate_limit_bucket where scope like 'RL10:%'");
    const [open, closed] = [await newReport(), await newReport()];
    await dbPool().query(
      "update public.report set status = 'dismissed', closed_at = now() where id = $1",
      [closed],
    );
    const now = new Date();
    expect(await dueAt("due_reports", open, at(now, 4000))).toBe(false);
    expect(await dueAt("due_reports", closed, at(now, 364))).toBe(false);
    expect(await dueAt("due_reports", closed, at(now, 365, 1000))).toBe(true);
    await rolledBack(async (client) => {
      const action = await scalar<string>(
        client,
        `insert into public.moderation_log
           (actor_id, action, target_type, target_id, target_user_id, report_id, reason)
         values ($1, 'warning', 'user', $2, $2, $3, 'سبب تجريبي') returning id::text`,
        [third.id, seller.id, closed],
      );
      await client.query("update public.report set moderation_action_id = $2 where id = $1", [
        closed,
        action,
      ]);
      await setClock(client, at(now, 365, 1000));
      await retention(client, "reports", 10_000, true);
      const { rows } = await client.query(
        `select (select count(*)::int from public.report where id = $1) as closed,
                (select count(*)::int from public.report_evidence where report_id = $1) as evidence,
                (select count(*)::int from public.report where id = $2) as open,
                (select count(*)::int from public.moderation_log
                  where id = $3 and report_id is null) as decision`,
        [closed, open, action],
      );
      expect(rows[0]).toEqual({ closed: 0, evidence: 0, open: 1, decision: 1 });
    });
  });

  it("a decision's record leaves at 730 days, and the ban stays in force", async () => {
    const now = new Date();
    await rolledBack(async (client) => {
      await client.query("update public.account_control set status = 'banned' where user_id = $1", [
        third.id,
      ]);
      const id = await scalar<string>(
        client,
        `insert into public.moderation_log
           (actor_id, action, target_type, target_id, target_user_id, reason, previous_status, created_at)
         values ($1, 'ban', 'user', $2, $2, 'سبب تجريبي', 'active', $3) returning id::text`,
        [seller.id, third.id, now],
      );
      const left = () =>
        scalar(client, "select count(*)::int from public.moderation_log where id = $1", [id]);
      await setClock(client, at(now, 729));
      await retention(client, "moderation_log", 10_000, true);
      expect(await left()).toBe(1);
      await setClock(client, at(now, 730));
      await retention(client, "moderation_log", 10_000, true);
      expect(await left()).toBe(0);
      expect(
        await scalar(client, "select status::text from public.account_control where user_id = $1", [
          third.id,
        ]),
      ).toBe("banned");
    });
  });

  it("a notification leaves at 90 days", async () => {
    const now = new Date();
    await rolledBack(async (client) => {
      const id = await scalar<string>(
        client,
        `insert into public.notification (recipient_id, event_type, context_type, context_id, dedupe_key, created_at)
         values ($1, 'wanted.expired', 'wanted', $2, 'retention-test', $3) returning id::text`,
        [buyer.id, randomUUID(), now],
      );
      const left = () =>
        scalar(client, "select count(*)::int from public.notification where id = $1", [id]);
      await setClock(client, at(now, 89));
      await retention(client, "notifications", 10_000, true);
      expect(await left()).toBe(1);
      await setClock(client, at(now, 90));
      await retention(client, "notifications", 10_000, true);
      expect(await left()).toBe(0);
    });
  });
});

describe("RET08, RET12 the technical records (DEC119 i)", () => {
  it("each leaves at its time, and what is still in use stays", async () => {
    const now = new Date();
    await rolledBack(async (client) => {
      await setClock(client, now);
      const scope = `T81:${randomUUID().slice(0, 8)}`;
      await client.query(
        `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
         values ($1, sha256('a'), $2::timestamptz, 1, $2::timestamptz - interval '1 second'),
                ($1, sha256('b'), $2::timestamptz, 1, $2::timestamptz + interval '1 hour')`,
        [scope, now],
      );
      await client.query(
        `insert into app.idempotency_record (actor_key, route, request_key, payload_hash, state, result, expires_at)
         values ($1, 'T81', gen_random_uuid(), sha256('a'), 'succeeded', '{}', $2::timestamptz),
                ($1, 'T81', gen_random_uuid(), sha256('b'), 'succeeded', '{}', $2::timestamptz + interval '1 hour')`,
        [scope, now],
      );
      await client.query(
        `insert into app.job (kind, status, attempts, completed_at, dedupe_key)
         select 'test.t81', x.status::public.job_status, 1, $2::timestamptz - make_interval(days => x.days),
                $1 || x.status || x.days
           from (values ('done', 30), ('done', 29), ('dead', 90), ('dead', 89)) x(status, days)`,
        [scope, now],
      );
      await client.query(
        `insert into app.admin_session (session_id, user_id, started_at, last_seen_at, ended_at)
         values (gen_random_uuid(), $1, $2::timestamptz - interval '33 hours', $2::timestamptz - interval '33 hours', null),
                (gen_random_uuid(), $1, $2::timestamptz - interval '31 hours', $2::timestamptz - interval '31 hours', null)`,
        [third.id, now],
      );
      const logs = [randomUUID(), randomUUID()];
      await client.query(
        `insert into auth.audit_log_entries (instance_id, id, payload, created_at, ip_address)
         values ('00000000-0000-0000-0000-000000000000', $1, '{}', $3::timestamptz - interval '30 days', ''),
                ('00000000-0000-0000-0000-000000000000', $2, '{}', $3::timestamptz - interval '29 days', '')`,
        [...logs, now],
      );
      for (const type of ["rate_limits", "idempotency", "jobs", "admin_sessions", "auth_log"]) {
        await retention(client, type, 10_000, true);
      }
      const { rows } = await client.query(
        `select (select count(*)::int from app.rate_limit_bucket where scope = $1) as buckets,
                (select count(*)::int from app.idempotency_record where actor_key = $1) as keys,
                (select array_agg(status::text || extract(day from $4::timestamptz - completed_at)
                                  order by status::text)
                   from app.job where dedupe_key like $1 || '%') as jobs,
                (select count(*)::int from app.admin_session where user_id = $3) as sessions,
                (select count(*)::int from auth.audit_log_entries where id = any($2::uuid[])) as logs`,
        [scope, logs, third.id, now],
      );
      expect(rows[0]).toEqual({
        buckets: 1,
        keys: 1,
        jobs: ["dead89", "done29"],
        sessions: 1,
        logs: 1,
      });
    });
  });
});

describe("DEC119 protection against a deletion by mistake", () => {
  /** Two closed requests due now, in the caller's transaction. */
  async function twoDue(client: import("pg").PoolClient): Promise<string[]> {
    const { rows } = await client.query<{ id: string }>(
      `insert into public.wanted_request
         (requester_id, category_id, title, description, status, closed_reason, first_closed_at,
          closed_at, expires_at, created_at)
       select $1, (select id from public.category limit 1), 'طلب قديم تجريبي', 'وصف طلب قديم تجريبي',
              'closed', 'owner', now() - interval '366 days', now() - interval '366 days',
              now() - interval '370 days', now() - interval '400 days'
         from generate_series(1, 2)
       returning id::text`,
      [buyer.id],
    );
    return rows.map((row) => row.id);
  }
  const left = (client: import("pg").PoolClient, ids: string[]) =>
    scalar<number>(
      client,
      "select count(*)::int from public.wanted_request where id = any($1::uuid[])",
      [ids],
    );

  it("RETENTION_MODE=count deletes nothing of any type and logs the numbers", async () => {
    await rolledBack(async (client) => {
      const ids = await twoDue(client);
      await client.query(
        `insert into app.rate_limit_bucket (scope, key_hash, window_start, count, expires_at)
         values ('T81:count', sha256('a'), now(), 1, now() - interval '1 day')`,
      );
      const { result, lines } = await runRetentionJob(client, "retention.purge", {
        mode: "count",
        limit: 10_000,
      });
      expect(result).toEqual({ deleted: 0, over_limit: 0 });
      expect(await left(client, ids)).toBe(2);
      expect(
        await scalar(
          client,
          "select count(*)::int from app.rate_limit_bucket where scope = 'T81:count'",
        ),
      ).toBe(1);
      const contents = lines.find((line) => line.fields.type === "contents");
      expect(contents?.event).toBe("retention.type");
      expect(contents?.fields).toMatchObject({ mode: "count", deleted: 0 });
      expect(Number(contents?.fields.due)).toBeGreaterThanOrEqual(2);
      // Counts only: no identifier, name or text in the log.
      expect(JSON.stringify(lines)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}|[؀-ۿ]|@/);
    });
  });

  it("more due than the limit deletes nothing of that type and logs retention.over_limit", async () => {
    await rolledBack(async (client) => {
      const ids = await twoDue(client);
      const { result, lines } = await runRetentionJob(client, "retention.purge", {
        mode: "delete",
        limit: 1,
      });
      expect(Number(result.over_limit)).toBeGreaterThanOrEqual(1);
      expect(await left(client, ids)).toBe(2);
      const over = lines.find(
        (line) => line.event === "retention.over_limit" && line.fields.type === "contents",
      );
      expect(over?.level).toBe("error");
      expect(over?.fields).toMatchObject({ limit: 1 });
    });
  });

  it("DEC71 a second run finds nothing left", async () => {
    await rolledBack(async (client) => {
      const ids = await twoDue(client);
      const settings = { mode: "delete", limit: 10_000 } as const;
      await runRetentionJob(client, "retention.purge", settings);
      expect(await left(client, ids)).toBe(0);
      const { lines } = await runRetentionJob(client, "retention.purge", settings);
      for (const line of lines)
        expect(line.fields, String(line.fields.type)).toMatchObject({ due: 0 });
    });
  });

  it("SEC02 only souq_worker runs the retention functions, with known types and limits", async () => {
    for (const role of ["souq_web", "authenticated", "anon"] as const) {
      await rolledBack(async (client) => {
        await actAs(client, role, memberClaims(buyer.id));
        expect(
          await dbError(client, "select app.retention_purge('contents', 1, false)"),
        ).toMatchObject({ code: "42501" });
      });
    }
    await rolledBack(async (client) => {
      await client.query("set local role souq_worker");
      expect(
        await dbError(client, "select app.retention_purge('listing', 1, false)"),
      ).toMatchObject({ code: "22023" });
    });
    await rolledBack(async (client) => {
      await client.query("set local role souq_worker");
      expect(
        await dbError(client, "select app.retention_purge('contents', 0, true)"),
      ).toMatchObject({ code: "22023" });
    });
  });

  it("a fresh listing, conversation and deal are not due", async () => {
    const listing = await listingOf();
    const { id } = await start(listing);
    const deal = await completedDeal(id);
    const now = new Date();
    expect(await dueAt("due_conversations", id, now)).toBe(false);
    expect(await dueAt("due_deals", deal.id, now)).toBe(false);
    expect(await dueAt("due_listings", listing, now)).toBe(false);
    expect(await exists("listing", listing)).toBe(true);
  });
});
