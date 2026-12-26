// Task 7.5 (plan/task-7.5.md, DEC115): content moderation with the real server code
// (lib/admin/content.ts), the real worker jobs and the real database. API089, API090, API116,
// API117, API118, FR54, BR17, BR27, BR36, SEC08, SEC09, RL12, TC35, TC51, TC57, TC76, TC80, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { ContentType } from "@souq/domain";
import { openAdminAccount } from "../../apps/web/lib/admin/accounts.ts";
import {
  adminContentRequest,
  adminContentRows,
  moderatableTargets,
  moderateContent,
  moderateProfile,
  openAdminContent,
  readAdminListings,
  type AdminContentDetail,
} from "../../apps/web/lib/admin/content.ts";
import { decideReport, readAdminReport } from "../../apps/web/lib/admin/reports.ts";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import {
  readConversation,
  startConversation,
  type InboxContext,
} from "../../apps/web/lib/conversations/conversations.ts";
import type { MessagesContext } from "../../apps/web/lib/conversations/messages.ts";
import { sendMessage } from "../../apps/web/lib/conversations/messages.ts";
import { changeDeal, createDeal, readDeal, type Deal } from "../../apps/web/lib/deals/deals.ts";
import { ApiError } from "../../apps/web/lib/http/errors.ts";
import { readPublicListing } from "../../apps/web/lib/listings/public.ts";
import { mediaAccess } from "../../apps/web/lib/media/access.ts";
import { readNotificationPage } from "../../apps/web/lib/notifications/list.ts";
import { sendOffer } from "../../apps/web/lib/offers/offers.ts";
import { createReport } from "../../apps/web/lib/reports/reports.ts";
import { createReview } from "../../apps/web/lib/reviews/reviews.ts";
import { jsonRequest } from "./_harness/auth-flow.ts";
import { closeDb, dbPool, rolledBack, scalar } from "./_harness/db.ts";
import {
  editOutcome,
  listingInput,
  myListings,
  publish,
  readyImage,
  runMediaPublish,
  transitionOutcome,
} from "./_harness/listings.ts";
import { TEST_APP_SECRET, fixtureListing, readContext, uniqueWord } from "./_harness/market.ts";
import {
  archiveListingsOf,
  currentAvatar,
  patchProfile,
  profileReviews,
  profileVersion,
  publicProfile,
  publicRowCount,
  readyAvatar,
  runAvatarPublish,
} from "./_harness/profile.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { assertRan, objectExists, signer, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import {
  closeWantedOf,
  editWantedOutcome,
  fixtureWanted,
  myWanted,
  publicWanted,
  transitionWantedOutcome,
} from "./_harness/wanted.ts";
import { webDb } from "./_harness/web.ts";

const db = webDb();
const CONTACT = "contact@souqjamia1.test";
const SECRET = "سبب إدارة المحتوى السري";

interface Member {
  id: string;
  name: string;
  identity: Identity;
}
const members: string[] = [];

async function newMember(name = "عضو محتوى تجريبي"): Promise<Member> {
  const member = await signUpMember(name);
  const { identity } = await memberIdentity(member);
  members.push(member.id);
  return { id: member.id, name, identity };
}

async function maintain(sql: string, params: unknown[]): Promise<void> {
  const client = await dbPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.role_maintenance', 'on', true)");
    await client.query(sql, params);
    await client.query("commit");
  } finally {
    client.release();
  }
}

let sharedOwner: Member | null = null;
async function owner(): Promise<Member> {
  if (sharedOwner === null) {
    sharedOwner = await newMember("مالك محتوى تجريبي");
    await maintain(
      `insert into public.role_grant (user_id, role, granted_by, reason)
       values ($1, 'owner', null, 'integration test owner')`,
      [sharedOwner.id],
    );
  }
  return sharedOwner;
}

async function newModerator(): Promise<Member> {
  const boss = await owner();
  const member = await newMember("مشرف محتوى تجريبي");
  await dbPool().query(
    `insert into public.role_grant (user_id, role, granted_by, reason)
     values ($1, 'moderator', $2, 'integration test moderator')`,
    [member.id, boss.id],
  );
  return member;
}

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

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiError) {
      const field = error.fieldErrors[0];
      return field === undefined ? error.code : `${error.code}:${field.field}:${field.code}`;
    }
    throw error;
  }
  return "OK";
}

/** Runs SQL as souq_web with the member's claims (or none), rolled back: rows or the error. */
async function sqlAs(identity: Identity | null, sql: string): Promise<string> {
  return rolledBack(async (client) => {
    await client.query("set local role souq_web");
    if (identity !== null) {
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(identity.claims),
      ]);
    }
    try {
      return `rows:${String((await client.query(sql)).rowCount)}`;
    } catch (error) {
      return (error as { message?: string }).message ?? "";
    }
  });
}

/** Enters (or keeps) the staff member's admin session, as every admin page does first. */
async function enter(staff: Member): Promise<void> {
  await readAdminListings(
    ctx(staff.identity),
    adminContentRequest(new URLSearchParams({ limit: "1" }), false),
  );
}

async function open(staff: Member, type: ContentType, id: string): Promise<AdminContentDetail> {
  await enter(staff);
  return db.withActor(staff.identity.claims, trace(), (tx) =>
    openAdminContent(tx, type, id, inject("stack").apiUrl),
  );
}

const TABLE = { listing: "listing", wanted: "wanted_request", review: "review" } as const;
function versionOf(type: ContentType, id: string): Promise<number> {
  return scalar<number>(dbPool(), `select version from public.${TABLE[type]} where id = $1`, [id]);
}

async function moderate(
  staff: Member,
  type: ContentType,
  id: string,
  action: "hide" | "unhide",
  options: { version?: number; notice?: string | null; identity?: Identity; reason?: string } = {},
) {
  const notice = options.notice === undefined ? "other" : options.notice;
  return moderateContent(ctx(options.identity ?? staff.identity), type, id, {
    action,
    reason: options.reason ?? SECRET,
    ...(action === "hide" || options.notice !== undefined ? { notice_reason: notice } : {}),
    expected_version: options.version ?? (await versionOf(type, id)),
  });
}

async function profileAction(
  staff: Member,
  id: string,
  action: "reset_display_name" | "remove_avatar",
  version?: number,
) {
  return moderateProfile(ctx(staff.identity), id, {
    action,
    reason: SECRET,
    notice_reason: "harassment",
    expected_version: version ?? (await profileVersion(id)),
  });
}

async function count(sql: string, params: unknown[]): Promise<number> {
  return Number(await scalar<string>(dbPool(), sql, params));
}
const notices = (id: string, event: string) =>
  count(
    "select count(*)::text from public.notification where recipient_id = $1 and event_type = $2",
    [id, event],
  );
const audits = (action: string, id: string) =>
  count("select count(*)::text from app.audit_event where action = $1 and target_id = $2", [
    action,
    id,
  ]);

async function report(
  member: Member,
  type: ContentType | "user",
  id: string,
  reason = "fraud",
): Promise<string> {
  const request = new Request("http://localhost:3000/api/reports", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({ target_type: type, target_id: id, reason }),
  });
  return (await createReport(request, ctx(member.identity))).receipt.id;
}

async function pair() {
  const seller = await newMember("بائع محتوى تجريبي");
  const buyer = await newMember("مشتري محتوى تجريبي");
  const listing = await fixtureListing(seller.id, {
    title: "إعلان محتوى تجريبي",
    priceMinor: 20_000,
  });
  const conversation = await start(buyer, { listing_id: listing });
  return { seller, buyer, listing, conversation };
}

async function start(member: Member, body: Record<string, string>): Promise<string> {
  return (await startConversation(jsonRequest("/api/conversations", body), ctx(member.identity)))
    .conversation.id;
}

async function offer(member: Member, conversation: string): Promise<string> {
  return (
    await sendOffer(
      jsonRequest("/api/x", { amount_minor: 15_000, client_message_id: randomUUID() }),
      ctx(member.identity),
      conversation,
    )
  ).offer.id;
}
const offerState = (id: string) =>
  scalar<string>(
    dbPool(),
    "select status::text || ':' || coalesce(cancel_reason::text, '') from public.offer where id = $1",
    [id],
  );

async function deal(seller: Member, conversation: string): Promise<Deal> {
  const request = new Request("http://localhost:3000/api/deals", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({ conversation_id: conversation }),
  });
  return (await createDeal(request, ctx(seller.identity))).deal;
}

function confirm(buyer: Member, value: Deal): Promise<Deal> {
  return changeDeal(
    jsonRequest("/api/x", { expected_version: value.version }),
    ctx(buyer.identity),
    value.id,
    "confirm",
  );
}

async function review(member: Member, dealId: string, rating: number, comment: string) {
  const request = new Request("http://localhost:3000/api/x", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({ rating, comment }),
  });
  return (await createReview(request, ctx(member.identity), dealId)).review;
}

/** A completed deal both parties reviewed; the buyer's review of the seller. */
async function reviewed() {
  const p = await pair();
  const completed = await confirm(p.buyer, await deal(p.seller, p.conversation));
  const mine = await review(p.buyer, completed.id, 1, "تعليق مسيء تجريبي");
  await review(p.seller, completed.id, 5, "تعامل جيد");
  return { ...p, deal: completed.id, review: mine.id };
}

function notificationTexts(member: Member) {
  return readNotificationPage(db, member.identity, trace(), {
    cursor: null,
    limit: 20,
    appSecret: TEST_APP_SECRET,
    contactEmail: CONTACT,
  });
}

afterAll(async () => {
  await maintain("delete from public.role_grant where user_id = any($1::uuid[])", [members]);
  await dbPool().query("delete from app.admin_session where user_id = any($1::uuid[])", [members]);
  await dbPool().query(
    `update public.report set status = 'dismissed', closed_at = now(), decision = 'dismiss',
            decision_reason = 'integration test cleanup', version = version + 1,
            decided_by = coalesce($2::uuid, reporter_id)
      where reporter_id = any($1::uuid[]) and closed_at is null`,
    [members, sharedOwner?.id ?? null],
  );
  await archiveListingsOf(members);
  await closeWantedOf(members);
  await db.end();
  await closeDb();
});

beforeEach(async () => {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope like 'RL12:%' or scope like 'RL06:%' or scope like 'RL07:%'
         or scope like 'RL09:%' or scope like 'DEC106:%' or scope like 'DEC78:%'`,
  );
});

describe("TC35 and BR36: a hidden content and its owner", () => {
  it.each(["active", "sold", "archived"] as const)(
    "TC35 a hidden %s listing: 404 for all, no owner action; shown again as it was",
    async (status) => {
      const boss = await owner();
      const seller = await newMember();
      const id = await fixtureListing(seller.id, { title: "إعلان يُخفى", status });
      await moderate(boss, "listing", id, "hide", { notice: "fraud" });
      expect(await readPublicListing(readContext(db), id)).toBeNull();
      expect(await readPublicListing(readContext(db, seller.identity.claims), id)).toBeNull();
      const version = await versionOf("listing", id);
      expect(
        await editOutcome(db, seller.identity, id, {
          title: "عنوان جديد للإعلان",
          expected_version: version,
        }),
      ).toMatchObject({ code: "FORBIDDEN" });
      for (const action of ["mark_sold", "archive", "restore"]) {
        expect(
          await transitionOutcome(db, seller.identity, id, { action, expected_version: version }),
        ).toMatchObject({ code: "FORBIDDEN" });
      }
      const [mine] = (await myListings(db, seller.identity, { status })).items;
      expect(mine).toMatchObject({ id, moderation_hidden: true, moderation_reason: "fraud" });
      await moderate(boss, "listing", id, "unhide");
      const [back] = (await myListings(db, seller.identity, { status })).items;
      expect(back).toMatchObject({ id, status, moderation_hidden: false, moderation_reason: null });
      expect((await readPublicListing(readContext(db), id)) !== null).toBe(status !== "archived");
    },
  );

  it("DEC115 h a request whose time passed while hidden comes back closed, expired", async () => {
    const boss = await owner();
    const member = await newMember();
    const id = await fixtureWanted(member.id, { title: "طلب يُخفى", ageDays: 29 });
    await moderate(boss, "wanted", id, "hide");
    expect(await publicWanted(db, id)).toBeNull();
    const version = await versionOf("wanted", id);
    for (const result of [
      await editWantedOutcome(db, member.identity, id, { urgent: true, expected_version: version }),
      await transitionWantedOutcome(db, member.identity, id, {
        action: "close",
        expected_version: version,
      }),
    ]) {
      expect(result).toMatchObject({ code: "FORBIDDEN" });
    }
    expect((await myWanted(db, member.identity, { status: "active" })).items[0]).toMatchObject({
      moderation_hidden: true,
      moderation_reason: "other",
    });
    await dbPool().query(
      `update public.wanted_request set created_at = created_at - interval '2 days',
              expires_at = expires_at - interval '2 days' where id = $1`,
      [id],
    );
    await moderate(boss, "wanted", id, "unhide");
    const shown = (await myWanted(db, member.identity, { status: "closed" })).items[0];
    expect(shown).toMatchObject({
      id,
      status: "closed",
      closed_reason: "expired",
      moderation_hidden: false,
    });
    expect(shown?.reopen_available_until).not.toBeNull();
  });

  it("DEC115 e the owner's notices: the reason and the tab; the lifting says so; no staff text", async () => {
    const boss = await owner();
    const seller = await newMember();
    const id = await fixtureListing(seller.id, { title: "إعلان الإشعار", status: "sold" });
    await moderate(boss, "listing", id, "hide", { notice: "fraud" });
    await moderate(boss, "listing", id, "unhide");
    expect(await notices(seller.id, "moderation.content_hidden")).toBe(1);
    expect(await notices(seller.id, "moderation.content_unhidden")).toBe(1);
    const page = JSON.stringify(await notificationTexts(seller));
    expect(page).toContain("أعادت إدارة الموقع إظهار أحد إعلاناتك.");
    expect(page).toContain("احتيال أو نصب");
    expect(page).toContain("/account/listings");
    expect(page).not.toContain(SECRET);
    const stored = await dbPool().query(
      `select action, metadata_minimal::text as text from app.audit_event where target_id = $1
       union all select event_type, dedupe_key from public.notification where recipient_id = $2
       union all select kind, payload::text from app.job where payload::text like '%' || $1::text || '%'`,
      [id, seller.id],
    );
    expect(JSON.stringify(stored.rows)).not.toContain(SECRET);
    expect(await audits("content.hidden", id)).toBe(1);
    expect(await audits("content.unhidden", id)).toBe(1);
    // The staff see both actions with the reasons.
    const history = (await open(boss, "listing", id)).history;
    expect(history.map((item) => item.action)).toEqual(["unhide_content", "hide_content"]);
    expect(history[1]).toMatchObject({ reason: SECRET, notice_reason: "fraud" });
    expect(history[1]?.reversed_at).not.toBeNull();
  });
});

describe("the plan's table: hidden, then shown again", () => {
  it("conversations go on without a link; a new one is 404, then possible again", async () => {
    const boss = await owner();
    const p = await pair();
    await sendMessage(
      jsonRequest("/api/x", { client_message_id: randomUUID(), body: "قبل" }),
      ctx(p.buyer.identity),
      p.conversation,
    );
    const newcomer = await newMember();
    await moderate(boss, "listing", p.listing, "hide");
    const context = async () =>
      JSON.stringify((await readConversation(ctx(p.buyer.identity), p.conversation)).context);
    const hidden = await context();
    expect(hidden).not.toContain("إدارة");
    expect(
      await codeOf(() =>
        sendMessage(
          jsonRequest("/api/x", { client_message_id: randomUUID(), body: "أثناء" }),
          ctx(p.seller.identity),
          p.conversation,
        ),
      ),
    ).toBe("OK");
    expect(await codeOf(() => start(newcomer, { listing_id: p.listing }))).toBe("NOT_FOUND");
    await moderate(boss, "listing", p.listing, "unhide");
    expect(await context()).not.toBe(hidden);
    expect(await codeOf(() => start(newcomer, { listing_id: p.listing }))).toBe("OK");
  });

  it("a pending offer is cancelled and stays so; a new one is possible after the lifting", async () => {
    const boss = await owner();
    const p = await pair();
    const pending = await offer(p.buyer, p.conversation);
    await moderate(boss, "listing", p.listing, "hide");
    expect(await offerState(pending)).toBe("cancelled:context_closed");
    expect(await codeOf(() => offer(p.buyer, p.conversation))).toBe("CONTEXT_CLOSED");
    await moderate(boss, "listing", p.listing, "unhide");
    expect(await offerState(pending)).toBe("cancelled:context_closed");
    expect(await codeOf(() => offer(p.buyer, p.conversation))).toBe("OK");
  });

  it("DEC115 r a pending deal stays, the staff know it exists, and completing it returns the listing sold", async () => {
    const boss = await owner();
    const p = await pair();
    const pending = await deal(p.seller, p.conversation);
    const before = await open(boss, "listing", p.listing);
    expect(before.pending_deal).toBe(true);
    expect(JSON.stringify(before)).not.toContain(p.buyer.id);
    expect(JSON.stringify(before)).not.toContain(p.buyer.name);
    await moderate(boss, "listing", p.listing, "hide");
    expect((await readDeal(ctx(p.seller.identity), pending.id)).status).toBe("pending");
    await confirm(p.buyer, pending);
    await moderate(boss, "listing", p.listing, "unhide");
    expect(await open(boss, "listing", p.listing)).toMatchObject({
      status: "sold",
      pending_deal: false,
    });
  });

  it("a new deal is CONTEXT_CLOSED while hidden, and possible after", async () => {
    const boss = await owner();
    const p = await pair();
    await moderate(boss, "listing", p.listing, "hide");
    expect(await codeOf(() => deal(p.seller, p.conversation))).toBe("CONTEXT_CLOSED");
    await moderate(boss, "listing", p.listing, "unhide");
    expect(await codeOf(() => deal(p.seller, p.conversation))).toBe("OK");
  });

  it("SEC08 the public image copies go and come back; staff open a hidden one, audited, others not", async () => {
    const boss = await owner();
    const seller = await newMember();
    const image = await readyImage(db, seller.identity);
    const { listing } = await publish(db, seller.identity, await listingInput([image]));
    assertRan(await runMediaPublish(listing.id));
    const file = () => objectExists("media-public", `${image}/w600.webp`);
    expect(await file()).toBe(true);
    expect((await open(boss, "listing", listing.id)).images[0]?.image).not.toBeNull();
    await moderate(boss, "listing", listing.id, "hide");
    assertRan(await runMediaPublish(listing.id));
    expect(await file()).toBe(false);
    expect((await open(boss, "listing", listing.id)).images).toEqual([
      { media_id: image, image: null },
    ]);
    const access = (identity: Identity) =>
      mediaAccess(jsonRequest("/api/x", { listing_id: listing.id }), image, ctx(identity));
    const opened = JSON.stringify(await access(boss.identity));
    expect(opened).toContain("media-private");
    expect(await audits("content.image_viewed", listing.id)).toBe(1);
    expect(await codeOf(() => access(seller.identity))).not.toBe("OK");
    await moderate(boss, "listing", listing.id, "unhide");
    assertRan(await runMediaPublish(listing.id));
    expect(await file()).toBe(true);
  }, 60_000);
});

describe("TC51 and TC80: a review", () => {
  it("TC51 TC80 hidden: the count and average leave it out, its subject sees no text; then back", async () => {
    const boss = await owner();
    const p = await reviewed();
    const rating = async () => (await publicProfile(db, p.seller.id))?.rating;
    expect(await rating()).toMatchObject({ count: 1, average: 1 });
    await moderate(boss, "review", p.review, "hide", { notice: "harassment" });
    expect(await rating()).toMatchObject({ count: 0 });
    expect(JSON.stringify(await profileReviews(db, p.seller.id))).not.toContain("تعليق مسيء");
    const subject = await readDeal(ctx(p.seller.identity), p.deal);
    expect(subject.received_review).toMatchObject({ hidden: true });
    expect(JSON.stringify(subject)).not.toContain("تعليق مسيء");
    const author = await readDeal(ctx(p.buyer.identity), p.deal);
    expect(author.my_review).toMatchObject({
      hidden: true,
      hidden_reason: "harassment",
      comment: "تعليق مسيء تجريبي",
    });
    // The notice goes to its author, and opens the deal.
    expect(await notices(p.seller.id, "moderation.content_hidden")).toBe(0);
    expect(JSON.stringify(await notificationTexts(p.buyer))).toContain(`/account/deals/${p.deal}`);
    await moderate(boss, "review", p.review, "unhide");
    expect(await rating()).toMatchObject({ count: 1, average: 1 });
    expect((await readDeal(ctx(p.seller.identity), p.deal)).received_review).toMatchObject({
      hidden: false,
      comment: "تعليق مسيء تجريبي",
    });
  });

  it("DEC108 a a review that does not show yet is the same NOT_FOUND", async () => {
    const boss = await owner();
    const p = await pair();
    const completed = await confirm(p.buyer, await deal(p.seller, p.conversation));
    const early = await review(p.buyer, completed.id, 2, "لم يظهر بعد");
    expect(await codeOf(() => open(boss, "review", early.id))).toBe("NOT_FOUND");
    expect(await codeOf(() => moderate(boss, "review", early.id, "hide"))).toBe("NOT_FOUND");
  });
});

describe("TC57 and DEC115 c: who may act", () => {
  it("TC57 staff content is 404 for a moderator, one's own is SELF_ACTION, the owner may", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const other = await newModerator();
    const theirs = await fixtureListing(other.id, { title: "إعلان مشرف" });
    const own = await fixtureListing(moderator.id, { title: "إعلان النفس" });
    expect(await codeOf(() => open(moderator, "listing", theirs))).toBe("NOT_FOUND");
    expect(await codeOf(() => moderate(moderator, "listing", theirs, "hide"))).toBe("NOT_FOUND");
    expect(await codeOf(() => moderate(moderator, "listing", own, "hide"))).toBe("SELF_ACTION");
    expect((await open(moderator, "listing", own)).is_self).toBe(true);
    expect(await codeOf(() => moderate(boss, "listing", theirs, "hide"))).toBe("OK");
    expect(await codeOf(() => open(boss, "listing", randomUUID()))).toBe("NOT_FOUND");
  });

  it("DEC115 c s a moderator with an open report is FORBIDDEN and keeps «أبلغ»; the owner is not stopped", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const seller = await newMember();
    const [first, second] = [
      await fixtureListing(seller.id, { title: "إعلان أول" }),
      await fixtureListing(seller.id, { title: "إعلان ثان" }),
    ] as const;
    const targets = (staff: Member, type: ContentType | "user", ids: string[]) =>
      db.withActor(staff.identity.claims, trace(), (tx) => moderatableTargets(tx, type, ids));
    expect(await targets(moderator, "listing", [second])).toEqual([second]);
    await report(moderator, "listing", first);
    expect(await codeOf(() => moderate(moderator, "listing", second, "hide"))).toBe("FORBIDDEN");
    expect(await codeOf(() => profileAction(moderator, seller.id, "reset_display_name"))).toBe(
      "FORBIDDEN",
    );
    expect((await open(moderator, "listing", second)).reporter_blocked).toBe(true);
    expect(await targets(moderator, "listing", [second])).toEqual([]);
    expect(await targets(moderator, "user", [seller.id])).toEqual([]);
    expect(await targets(boss, "user", [seller.id, boss.id])).toEqual([seller.id]);
    expect(await targets(seller, "listing", [first])).toEqual([]);
  });

  it("SEC09 no password in five minutes: REAUTH_REQUIRED; an ended admin session: ADMIN_SESSION_EXPIRED", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const id = await fixtureListing((await newMember()).id, { title: "إعلان الجلسة" });
    const old = Math.floor(Date.now() / 1000) - 6 * 60;
    const stale = {
      ...boss.identity,
      amr: [{ method: "password", timestamp: old }],
    } as Identity;
    expect(await codeOf(() => moderate(boss, "listing", id, "hide", { identity: stale }))).toBe(
      "REAUTH_REQUIRED",
    );
    await enter(moderator);
    await dbPool().query(
      "update app.admin_session set ended_at = now(), end_reason = 'idle' where user_id = $1",
      [moderator.id],
    );
    expect(await codeOf(() => moderate(moderator, "listing", id, "hide"))).toBe(
      "ADMIN_SESSION_EXPIRED",
    );
    const member = await newMember();
    expect(await codeOf(() => moderate(member, "listing", id, "hide"))).toBe("FORBIDDEN");
    expect(
      await scalar(dbPool(), "select moderation_hidden_at from public.listing where id = $1", [id]),
    ).toBeNull();
  });

  it("the input, an old version, a repeat and RL12", async () => {
    const boss = await owner();
    const id = await fixtureListing((await newMember()).id, { title: "إعلان المدخلات" });
    const hide = (options: Parameters<typeof moderate>[4]) =>
      codeOf(() => moderate(boss, "listing", id, "hide", options));
    expect(await hide({ notice: null })).toContain("notice_reason");
    expect(await hide({ notice: "not_a_reason" })).toContain("notice_reason");
    expect(await hide({ reason: "  " })).toContain("reason");
    expect(await hide({ version: 99 })).toBe("STATE_CONFLICT");
    expect(await codeOf(() => moderate(boss, "listing", id, "unhide"))).toBe("STATE_CONFLICT");
    expect(await hide({})).toBe("OK");
    expect(await hide({})).toBe("STATE_CONFLICT");
    expect(
      await codeOf(() => moderate(boss, "listing", id, "unhide", { notice: "fraud" })),
    ).toContain("notice_reason");
    await dbPool().query(
      `update app.rate_limit_bucket set count = 60
        where scope = 'RL12:minute' and key_hash = sha256(convert_to($1::text, 'UTF8'))`,
      [boss.id],
    );
    expect(await codeOf(() => moderate(boss, "listing", id, "unhide"))).toBe("RATE_LIMITED");
  });
});

describe("DEC115 d: open cases", () => {
  it("DEC115 d a direct hiding with an open case is 409; from the case it closes; hidden already, no second notice", async () => {
    const boss = await owner();
    const seller = await newMember();
    const id = await fixtureListing(seller.id, { title: "إعلان عليه بلاغ" });
    const first = await report(await newMember(), "listing", id);
    expect((await open(boss, "listing", id)).reports).toMatchObject([
      { id: first, reason: "fraud", status: "received" },
    ]);
    expect(await codeOf(() => moderate(boss, "listing", id, "hide"))).toBe("STATE_CONFLICT");
    const decide = async (caseId: string) => {
      const current = await readAdminReport(ctx(boss.identity), caseId);
      return decideReport(ctx(boss.identity), caseId, {
        decision: "hide_content",
        reason: SECRET,
        notice_reason: "fraud",
        expected_version: current.version,
      });
    };
    expect((await decide(first)).status).toBe("actioned");
    expect((await open(boss, "listing", id)).hidden_at).not.toBeNull();
    // A case that came before the hiding was seen: opened again for the same listing.
    const late = await scalar<string>(
      dbPool(),
      `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason, target_label)
       values ($1, 'listing', $2, $3, 'spam', 'إعلان عليه بلاغ') returning id::text`,
      [(await newMember()).id, id, seller.id],
    );
    const closed = await decide(late);
    expect(closed).toMatchObject({ status: "actioned", notice_reason: "fraud" });
    expect(await notices(seller.id, "moderation.content_hidden")).toBe(1);
    expect((await open(boss, "listing", id)).history).toHaveLength(1);
  });

  it("DEC115 l the name and the avatar from a member's case", async () => {
    const boss = await owner();
    const member = await newMember("اسم مسيء تجريبي");
    const id = await report(await newMember(), "user", member.id, "harassment");
    const current = await readAdminReport(ctx(boss.identity), id);
    expect(current.account).toMatchObject({ has_avatar: false, name_system: false });
    const act = (decision: string) =>
      decideReport(ctx(boss.identity), id, {
        decision,
        reason: SECRET,
        notice_reason: "harassment",
        expected_version: current.version,
      });
    expect(await codeOf(() => act("remove_avatar"))).toBe("STATE_CONFLICT");
    expect((await act("reset_display_name")).decision).toBe("reset_display_name");
    expect((await publicProfile(db, member.id))?.display_name).toMatch(/^عضو \d{4}$/);
  });
});

describe("API118: the name and the avatar (DEC115 e, y, k)", () => {
  it("DEC115 y a reset name: «عضو» and four digits, the old one refused, seen by staff only", async () => {
    const boss = await owner();
    const member = await newMember("اسم مزعج تجريبي");
    await profileAction(boss, member.id, "reset_display_name");
    expect((await publicProfile(db, member.id))?.display_name).toMatch(/^عضو \d{4}$/);
    expect(await codeOf(() => profileAction(boss, member.id, "reset_display_name"))).toBe(
      "STATE_CONFLICT",
    );
    expect(
      await patchProfile(db, member.identity, member.id, { display_name: "اسم  مُزعج تجريبي" }),
    ).toMatchObject({ fieldErrors: [{ field: "display_name", code: "removed" }] });
    expect(
      await patchProfile(db, member.identity, member.id, { display_name: "اسم آخر تجريبي" }),
    ).toMatchObject({ status: 200 });
    const page = JSON.stringify(await notificationTexts(member));
    expect(page).toContain("غيّرت إدارة الموقع اسمك المعروض بسبب: إساءة أو مضايقة");
    expect(page).toContain(CONTACT);
    expect(page).not.toContain("اسم مزعج تجريبي");
    expect(page).not.toContain(SECRET);
    const audit = await dbPool().query(
      "select action, metadata_minimal::text as text from app.audit_event where target_id = $1",
      [member.id],
    );
    expect(JSON.stringify(audit.rows)).toContain("profile.name_reset");
    expect(JSON.stringify(audit.rows)).not.toContain("مزعج");
    await enter(boss);
    const detail = await db.withActor(boss.identity.claims, trace(), (tx) =>
      openAdminAccount(tx, member.id, { supabaseUrl: inject("stack").apiUrl, allHistory: false }),
    );
    expect(detail.history[0]).toMatchObject({
      action: "reset_display_name",
      previous_name: "اسم مزعج تجريبي",
    });
  });

  it("DEC115 k TC75 a removed avatar: its public copies go, it is never attached again; 409 without one", async () => {
    const boss = await owner();
    const member = await newMember();
    expect(await codeOf(() => profileAction(boss, member.id, "remove_avatar"))).toBe(
      "STATE_CONFLICT",
    );
    const avatar = await readyAvatar(db, member.identity);
    await patchProfile(db, member.identity, member.id, { avatar_id: avatar });
    assertRan(await runAvatarPublish(member.id));
    expect(await publicRowCount(avatar)).toBe("3");
    const version = await profileVersion(member.id);
    expect(await codeOf(() => profileAction(boss, member.id, "remove_avatar", version - 1))).toBe(
      "STATE_CONFLICT",
    );
    await profileAction(boss, member.id, "remove_avatar", version);
    expect(await currentAvatar(member.id)).toBeNull();
    assertRan(await runAvatarPublish(member.id, avatar));
    expect(await publicRowCount(avatar)).toBe("0");
    expect(await objectExists("media-public", `${avatar}/w150.webp`)).toBe(false);
    expect(
      (await patchProfile(db, member.identity, member.id, { avatar_id: avatar })).status,
    ).not.toBe(200);
    expect(await notices(member.id, "moderation.avatar_removed")).toBe(1);
    expect(await audits("profile.avatar_removed", member.id)).toBe(1);
  }, 60_000);

  it("TC57 never oneself, never a moderator's fellow staff", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    expect(await codeOf(() => profileAction(boss, boss.id, "reset_display_name"))).toBe(
      "SELF_ACTION",
    );
    expect(await codeOf(() => profileAction(moderator, boss.id, "reset_display_name"))).toBe(
      "NOT_FOUND",
    );
  });
});

describe("API089 and the page's tabs (DEC115 b)", () => {
  it("API089 filters, pages and hides staff content from a moderator; opening is audited", async () => {
    const boss = await owner();
    const moderator = await newModerator();
    const seller = await newMember();
    const word = uniqueWord();
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      const id = await fixtureListing(seller.id, { title: `${word} ${String(n)}` });
      await moderate(boss, "listing", id, "hide", { notice: "spam" });
      ids.unshift(id);
    }
    const staffListing = await fixtureListing(boss.id, { title: `${word} مالك` });
    await enter(moderator);
    const page = (query: Record<string, string>) =>
      readAdminListings(
        ctx(moderator.identity),
        adminContentRequest(new URLSearchParams(query), false),
      );
    const first = await page({ moderation: "hidden", limit: "2" });
    expect(first.items.map((item) => item.id)).toEqual(ids.slice(0, 2));
    expect(first.items[0]).toMatchObject({
      notice_reason: "spam",
      seller: { id: seller.id, display_name: seller.name },
    });
    const second = await page({
      moderation: "hidden",
      limit: "2",
      cursor: first.nextCursor ?? "",
    });
    expect(second.items[0]?.id).toBe(ids[2]);
    expect(await codeOf(() => page({ moderation: "any", cursor: first.nextCursor ?? "" }))).toBe(
      "INVALID_CURSOR",
    );
    const visible = await page({ moderation: "visible", limit: "50" });
    const shown = visible.items.map((item) => item.id);
    expect(shown).not.toContain(staffListing);
    expect(shown.some((id) => ids.includes(id))).toBe(false);
    expect(await codeOf(async () => page({ type: "wanted" }))).toBe("BAD_REQUEST:type:unknown");
    expect(JSON.stringify(first)).not.toContain(SECRET);
    await open(moderator, "listing", ids[0] ?? "");
    expect(await audits("content.viewed", ids[0] ?? "")).toBe(1);
  });

  it("the requests' and the reviews' tabs", async () => {
    const boss = await owner();
    const p = await reviewed();
    const wanted = await fixtureWanted(p.buyer.id, { title: "طلب في القائمة" });
    await moderate(boss, "wanted", wanted, "hide");
    await moderate(boss, "review", p.review, "hide");
    const rows = (type: ContentType) =>
      db.withActor(boss.identity.claims, trace(), (tx) =>
        adminContentRows(
          tx,
          TEST_APP_SECRET,
          adminContentRequest(new URLSearchParams({ type }), true),
        ),
      );
    expect((await rows("wanted")).items[0]).toMatchObject({ id: wanted, status: "active" });
    expect((await rows("review")).items[0]).toMatchObject({
      id: p.review,
      rating: 1,
      owner_id: p.buyer.id,
      status: null,
    });
  });
});

describe("DEC77: the new read functions", () => {
  const id = randomUUID();
  const reads = {
    contents: "select content_id from app.admin_contents('listing', 'hidden', null, null, null, 5)",
    content: `select content_id from app.admin_content('listing', '${id}')`,
    reports: `select report_id from app.admin_content_reports('listing', '${id}')`,
    history: `select action_id from app.admin_content_history('listing', '${id}')`,
  };
  const third = async (sql: string) => sqlAs((await newMember()).identity, sql);

  it("DEC77 app.admin_contents(): a third party without a role is FORBIDDEN", async () => {
    expect(await third(reads.contents)).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_contents(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.contents)).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_content(): a third party without a role is FORBIDDEN", async () => {
    expect(await third(reads.content)).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_content(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.content)).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_content_reports(): a third party without a role is FORBIDDEN", async () => {
    expect(await third(reads.reports)).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_content_reports(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.reports)).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.admin_content_history(): a third party without a role is FORBIDDEN", async () => {
    expect(await third(reads.history)).toBe("FORBIDDEN");
  });
  it("DEC77 app.admin_content_history(): a guest is UNAUTHENTICATED", async () => {
    expect(await sqlAs(null, reads.history)).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.moderatable_targets(): a third party without a role reads no row", async () => {
    const listing = await fixtureListing((await newMember()).id, { title: "إعلان الجدول" });
    expect(
      await third(
        `select target_id from app.moderatable_targets('listing', array['${listing}']::uuid[])`,
      ),
    ).toBe("rows:0");
  });
  it("DEC77 app.moderatable_targets(): a guest is UNAUTHENTICATED", async () => {
    expect(
      await sqlAs(null, "select target_id from app.moderatable_targets('listing', '{}'::uuid[])"),
    ).toBe("UNAUTHENTICATED");
  });
  it("DEC77 app.my_hidden_content(): a third party reads no row of another member's content", async () => {
    const seller = await newMember();
    const listing = await fixtureListing(seller.id, { title: "إعلان السبب" });
    await moderate(await owner(), "listing", listing, "hide");
    const sql = `select content_id from app.my_hidden_content('listing', array['${listing}']::uuid[])`;
    expect(await third(sql)).toBe("rows:0");
    expect(await sqlAs(seller.identity, sql)).toBe("rows:1");
  });
  it("DEC77 app.my_hidden_content(): a guest is UNAUTHENTICATED", async () => {
    expect(
      await sqlAs(null, "select content_id from app.my_hidden_content('listing', '{}'::uuid[])"),
    ).toBe("UNAUTHENTICATED");
  });
});
