// Task 4.7 (plan/task-4.7.md): the public profile with the real server code (lib/profile/public.ts)
// and the real database. FR14, UC04, NFR14, DEC88, API017 to API019, TC05, TC80, DEC77.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { fixtureListing } from "./_harness/market.ts";
import {
  archiveListingsOf,
  profileListings,
  profilePage,
  profileReviews,
  publicProfile,
} from "./_harness/profile.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { signUpMember } from "./_harness/users.ts";
import { closeWantedOf, fixtureWanted } from "./_harness/wanted.ts";
import { changeMember, webDb } from "./_harness/web.ts";

const db = webDb();
const MINUTE = 60_000;

interface Member {
  id: string;
  identity: Identity;
}

const members: string[] = [];

async function newMember(): Promise<Member> {
  const member = await signUpMember();
  const { identity } = await memberIdentity(member);
  members.push(member.id);
  return { id: member.id, identity };
}

const SUSPEND =
  "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1";
const BAN = "update public.account_control set status = 'banned' where user_id = $1";
const REQUEST_DELETION =
  "update public.account_control set deletion_requested_at = now() where user_id = $1";

let seller: Member;
let reader: Member;

beforeAll(async () => {
  seller = await newMember();
  reader = await newMember();
});

afterAll(async () => {
  await archiveListingsOf(members);
  await closeWantedOf(members);
  await db.end();
  await closeDb();
});

/** Every page of a profile tab, following the cursor. */
async function allIds(id: string, status: "active" | "sold", limit: number): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const result = await profileListings(db, id, status, cursor, limit);
    if (result === null) throw new Error("profile not found");
    ids.push(...result.cards.map((card) => card.id));
    cursor = result.nextCursor;
    if (cursor === null) break;
  }
  return ids;
}

describe("API017 and API019: the public profile (FR14, UC04)", () => {
  it("TC05 public profile without reviews shows new seller", async () => {
    const profile = await publicProfile(db, seller.id);
    expect(profile).toMatchObject({
      id: seller.id,
      avatar: null,
      student_badge: false,
      rating: { count: 0, average: null },
    });
    expect(profile?.joined_month).toMatch(/^\d{4}-\d{2}$/);
    expect(await profileReviews(db, seller.id)).toEqual({
      reviews: [],
      nextCursor: null,
      rating: { count: 0, average: null },
    });
    await expect(profileReviews(db, seller.id, "anything")).rejects.toMatchObject({
      code: "INVALID_CURSOR",
    });
  });

  it("TC80 profile listing pages, a deactivated college and public fields only", async () => {
    const owner = await newMember();
    const base = Date.now() - 60 * MINUTE;
    const same = new Date(base + 10 * MINUTE);
    const a = await fixtureListing(owner.id, { title: "إعلان أول", createdAt: new Date(base) });
    const b = await fixtureListing(owner.id, { title: "إعلان ثانٍ", createdAt: same });
    const c = await fixtureListing(owner.id, { title: "إعلان ثالث", createdAt: same });
    const d = await fixtureListing(owner.id, {
      title: "إعلان رابع",
      createdAt: new Date(base + 20 * MINUTE),
    });
    await fixtureListing(owner.id, { title: "إعلان مخفي", hidden: true });
    await fixtureListing(owner.id, { title: "إعلان مؤرشف", status: "archived" });
    const sold1 = await fixtureListing(owner.id, {
      title: "مباع قديم",
      status: "sold",
      createdAt: new Date(base),
    });
    const sold2 = await fixtureListing(owner.id, {
      title: "مباع حديث",
      status: "sold",
      createdAt: new Date(base + 30 * MINUTE),
    });

    // Newest first, then the id (equal created_at), across pages of two.
    const tie = [b, c].sort().reverse();
    expect(await allIds(owner.id, "active", 2)).toEqual([d, ...tie, a]);
    // Owner item f: last sold first.
    expect(await allIds(owner.id, "sold", 1)).toEqual([sold2, sold1]);

    // The cursor is bound to the profile and the status.
    const first = await profileListings(db, owner.id, "active", null, 2);
    const cursor = first?.nextCursor ?? "";
    expect(cursor).not.toBe("");
    await expect(profileListings(db, owner.id, "sold", cursor, 2)).rejects.toMatchObject({
      code: "INVALID_CURSOR",
    });
    await expect(profileListings(db, seller.id, "active", cursor, 2)).rejects.toMatchObject({
      code: "INVALID_CURSOR",
    });
    await expect(profileListings(db, owner.id, "active", "forged", 2)).rejects.toMatchObject({
      code: "INVALID_CURSOR",
    });

    // Owner item e: the tab counts leave out what the public may not see.
    const page = await profilePage(db, owner.id, "listings");
    expect(page?.counts).toEqual({ active: 4, sold: 2, wanted: 0 });

    // A deactivated college keeps its name (TC80: the old reference meaning).
    const college = await scalar<string>(
      dbPool(),
      "select id::text from public.college where is_active order by display_order, id limit 1",
    );
    await dbPool().query("update public.profile set college_id = $2 where id = $1", [
      owner.id,
      college,
    ]);
    const label = await scalar<string>(
      dbPool(),
      "select label_ar from public.college where id = $1",
      [college],
    );
    await dbPool().query("update public.college set is_active = false where id = $1", [college]);
    try {
      const profile = await publicProfile(db, owner.id);
      expect(profile?.college).toMatchObject({ id: college, label_ar: label });
      // Public fields only: no email, locale, version or account state.
      expect(Object.keys(profile ?? {}).sort()).toEqual(
        [
          "avatar",
          "college",
          "display_name",
          "id",
          "joined_month",
          "rating",
          "student_badge",
        ].sort(),
      );
      expect(JSON.stringify(profile)).not.toContain("@");
    } finally {
      await dbPool().query("update public.college set is_active = true where id = $1", [college]);
    }
  });

  it("DEC88 a suspended, banned or deletion-pending profile is the generic 404", async () => {
    for (const sql of [SUSPEND, BAN, REQUEST_DELETION]) {
      const member = await newMember();
      await fixtureListing(member.id, { title: "إعلان صاحب مخفي" });
      await fixtureWanted(member.id, { title: "طلب صاحب مخفي" });
      expect(await publicProfile(db, member.id)).not.toBeNull();
      await changeMember(member.id, sql);
      expect(await publicProfile(db, member.id)).toBeNull();
      expect(await profileListings(db, member.id, "active", null, 20)).toBeNull();
      expect(await profileReviews(db, member.id)).toBeNull();
      expect(await profilePage(db, member.id, "wanted")).toBeNull();
    }
    expect(await publicProfile(db, randomUUID())).toBeNull();
    expect(await publicProfile(db, "not-a-uuid")).toBeNull();
    expect(await profileReviews(db, randomUUID())).toBeNull();
  });

  it("DEC88 the wanted tab shows the active requests only", async () => {
    const member = await newMember();
    const active = await fixtureWanted(member.id, { title: "طلب نشط للملف" });
    await fixtureWanted(member.id, { title: "طلب موجود للملف", status: "found" });
    await fixtureWanted(member.id, { title: "طلب مغلق للملف", status: "closed" });
    // DEC87: past expires_at, before the worker made it lasting.
    await fixtureWanted(member.id, { title: "طلب منتهٍ للملف", ageDays: 61, expiresAfterDays: 60 });
    await fixtureWanted(member.id, { title: "طلب مخفي للملف", hidden: true });
    const page = await profilePage(db, member.id, "wanted");
    expect(page?.wanted?.map((card) => card.id)).toEqual([active]);
    expect(page?.counts.wanted).toBe(1);
    expect(page?.listings).toBeNull();
  });

  it("owner item d: a member's cards carry is_favorite and a guest's do not", async () => {
    const owner = await newMember();
    const listing = await fixtureListing(owner.id, { title: "إعلان للحفظ من الملف" });
    await dbPool().query("insert into public.favorite (user_id, listing_id) values ($1, $2)", [
      reader.id,
      listing,
    ]);
    const asMember = await profileListings(
      db,
      owner.id,
      "active",
      null,
      20,
      reader.identity.claims,
    );
    expect(asMember?.cards[0]).toMatchObject({ id: listing, is_favorite: true });
    const asGuest = await profileListings(db, owner.id, "active", null, 20);
    expect(asGuest?.cards[0]).not.toHaveProperty("is_favorite");
  });
});

describe("DEC77: the profile read functions", () => {
  it("DEC77 app.public_profile(): a member reads the same public profile as a guest", async () => {
    expect(await publicProfile(db, seller.id, reader.identity.claims)).toEqual(
      await publicProfile(db, seller.id),
    );
  });

  it("DEC77 app.public_profile(): a guest reads a visible profile and nothing of a hidden one", async () => {
    const member = await newMember();
    expect(await publicProfile(db, member.id)).not.toBeNull();
    await changeMember(member.id, SUSPEND);
    expect(await publicProfile(db, member.id)).toBeNull();
  });

  it("DEC77 app.profile_listings(): a member gets the same public cards as a guest", async () => {
    const owner = await newMember();
    await fixtureListing(owner.id, { title: "بطاقة للمقارنة" });
    const strip = (cards: { is_favorite?: boolean }[] | undefined) =>
      cards?.map((card) => {
        const copy = { ...card };
        delete copy.is_favorite;
        return copy;
      });
    const asMember = await profileListings(
      db,
      owner.id,
      "active",
      null,
      20,
      reader.identity.claims,
    );
    const asGuest = await profileListings(db, owner.id, "active", null, 20);
    expect(strip(asMember?.cards)).toEqual(strip(asGuest?.cards));
  });

  it("DEC77 app.profile_listings(): a guest reads public cards only", async () => {
    const owner = await newMember();
    const shown = await fixtureListing(owner.id, { title: "بطاقة ظاهرة" });
    await fixtureListing(owner.id, { title: "بطاقة مخفية", hidden: true });
    await fixtureListing(owner.id, { title: "بطاقة مؤرشفة", status: "archived" });
    const page = await profileListings(db, owner.id, "active", null, 20);
    expect(page?.cards.map((card) => card.id)).toEqual([shown]);
  });

  it("DEC77 app.profile_wanted(): a member gets the same active requests as a guest", async () => {
    const member = await newMember();
    await fixtureWanted(member.id, { title: "طلب للمقارنة" });
    const asMember = await profilePage(db, member.id, "wanted", reader.identity.claims);
    const asGuest = await profilePage(db, member.id, "wanted");
    expect(asMember?.wanted).toEqual(asGuest?.wanted);
  });

  it("DEC77 app.profile_wanted(): a guest reads active requests only", async () => {
    const member = await newMember();
    const active = await fixtureWanted(member.id, { title: "طلب ظاهر" });
    await fixtureWanted(member.id, { title: "طلب مغلق", status: "closed" });
    const page = await profilePage(db, member.id, "wanted");
    expect(page?.wanted?.map((card) => card.id)).toEqual([active]);
  });
});
