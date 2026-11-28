// Task 4.7 (plan/task-4.7.md): the avatar with the real upload pipeline, the real server code
// (API016, lib/account/profile.ts), the worker's avatar.publish and media.cleanup handlers and the
// real local Storage. FR61, DEC54, DEC88, RET01, DEC71, DEC78, TC75, DEC77.
// Needs `pnpm db:start` (with Storage) and applied migrations; run with `pnpm test:integration`.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { loadAccount } from "../../apps/web/lib/account/me.ts";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { publicUrl, readyImage } from "./_harness/listings.ts";
import { fixtureListing } from "./_harness/market.ts";
import {
  archiveListingsOf,
  avatarJobs,
  currentAvatar,
  patchProfile,
  profileVersion,
  publicProfile,
  publicRowCount,
  readyAvatar,
  resetDec78,
  runAvatarPublish,
} from "./_harness/profile.ts";
import { publicListing } from "./_harness/market.ts";
import { limitedSession, memberIdentity } from "./_harness/sessions.ts";
import { assertRan, objectExists, runMediaCleanup, trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { changeMember, webDb } from "./_harness/web.ts";

const db = webDb();
const VARIANTS = ["w150", "w600", "w1200"] as const;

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

let owner: Member;
let other: Member;

beforeAll(async () => {
  owner = await newMember();
  other = await newMember();
});

// DEC78 counts every successful edit; this file saves more than ten.
beforeEach(async () => {
  for (const id of members) await resetDec78(id);
});

afterAll(async () => {
  await archiveListingsOf(members);
  for (const id of members) await resetDec78(id);
  await db.end();
  await closeDb();
});

async function publicFiles(mediaId: string): Promise<boolean[]> {
  const found: boolean[] = [];
  for (const variant of [...VARIANTS, "master"]) {
    found.push(await objectExists("media-public", `${mediaId}/${variant}.webp`));
  }
  return found;
}

function account(member: Member) {
  return loadAccount(db, member.identity, trace(), inject("stack").apiUrl);
}

function imageSet(mediaId: string) {
  return {
    w150: publicUrl(mediaId, "w150"),
    w600: publicUrl(mediaId, "w600"),
    w1200: publicUrl(mediaId, "w1200"),
  };
}

async function save(member: Member, avatarId: string | null) {
  return patchProfile(db, member.identity, member.id, { avatar_id: avatarId });
}

describe("API016: avatar_id (TC75, DEC88)", () => {
  it("TC75 avatar of the wrong purpose, another owner or an expired upload", async () => {
    const listingImage = await readyImage(db, owner.identity);
    const card = await readyImage(db, owner.identity);
    await dbPool().query("update public.media_asset set purpose = 'student_card' where id = $1", [
      card,
    ]);
    const othersAvatar = await readyAvatar(db, other.identity);
    const expired = await readyAvatar(db, owner.identity);
    await dbPool().query(
      "update public.media_asset set expires_at = now() - interval '1 minute' where id = $1",
      [expired],
    );
    const rejected = await readyAvatar(db, owner.identity);
    await dbPool().query(
      `update public.media_asset set status = 'rejected', rejection_reason = 'corrupt'
        where id = $1`,
      [rejected],
    );
    const processing = await readyAvatar(db, owner.identity);
    await dbPool().query("update public.media_asset set status = 'processing' where id = $1", [
      processing,
    ]);
    const before = await profileVersion(owner.id);
    const avatarBefore = await currentAvatar(owner.id);

    for (const id of [listingImage, card, othersAvatar, expired, rejected, randomUUID()]) {
      expect(await save(owner, id)).toMatchObject({
        status: 422,
        code: "MEDIA_INVALID",
        fieldErrors: [{ field: "avatar_id", code: "invalid" }],
      });
    }
    expect(await save(owner, processing)).toMatchObject({
      status: 422,
      code: "MEDIA_NOT_READY",
      fieldErrors: [{ field: "avatar_id", code: "not_ready" }],
    });
    expect(await save(owner, "not-a-uuid")).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
    });
    // Nothing changed: the same version and avatar, so the safe fallback stays.
    expect(await profileVersion(owner.id)).toBe(before);
    expect(await currentAvatar(owner.id)).toBe(avatarBefore);
    expect((await publicProfile(db, owner.id))?.avatar).toBeNull();
  });

  it("TC75 another member's avatar already in use cannot be taken", async () => {
    const mine = await readyAvatar(db, other.identity);
    expect(await save(other, mine)).toMatchObject({ status: 200 });
    expect(await save(owner, mine)).toMatchObject({ status: 422, code: "MEDIA_INVALID" });
    expect(await save(other, null)).toMatchObject({ status: 200 });
  });

  it("x-access member: a guest, a recovery session and a restricted member are refused", async () => {
    const avatar = await readyAvatar(db, owner.identity);
    expect(await patchProfile(db, null, owner.id, { avatar_id: avatar })).toMatchObject({
      status: 401,
    });
    const limited = await memberIdentity(await limitedSession());
    expect(
      await patchProfile(db, limited.identity, limited.identity.userId, { avatar_id: avatar }),
    ).toMatchObject({ status: 403, code: "RECOVERY_SESSION_ONLY" });
    const banned = await newMember();
    const bannedAvatar = await readyAvatar(db, banned.identity);
    await changeMember(
      banned.id,
      "update public.account_control set status = 'banned' where user_id = $1",
    );
    expect(await save(banned, bannedAvatar)).toMatchObject({
      status: 403,
      code: "ACCOUNT_RESTRICTED",
    });
  });
});

describe("avatar.publish: the public copies follow the profile (DEC54, DEC88)", () => {
  it("DEC88 saving an avatar attaches it, detaches the old one and queues avatar.publish", async () => {
    const member = await newMember();
    const first = await readyAvatar(db, member.identity);
    const saved = await save(member, first);
    expect(saved).toMatchObject({ status: 200 });
    const version = await profileVersion(member.id);
    expect(
      await scalar<boolean>(
        dbPool(),
        "select expires_at is null from public.media_asset where id = $1",
        [first],
      ),
    ).toBe(true);
    expect((await avatarJobs(member.id)).map((job) => job.dedupe_key)).toEqual([
      `avatar.publish:${member.id}:${String(version)}`,
    ]);
    // Before the job: no public file, the initial for everyone, «قيد التجهيز» for the owner.
    expect(await publicFiles(first)).toEqual([false, false, false, false]);
    expect((await account(member)).me.avatar).toBeNull();
    expect((await account(member)).avatarPending).toBe(true);
    expect((await publicProfile(db, member.id))?.avatar).toBeNull();

    const run = await runAvatarPublish(member.id);
    assertRan(run);
    expect(run.result).toEqual({ copied: 3, removed: 0 });
    expect(await publicFiles(first)).toEqual([true, true, true, false]);
    expect(await publicRowCount(first)).toBe("3");
    expect((await account(member)).me.avatar).toEqual(imageSet(first));
    expect((await account(member)).avatarPending).toBe(false);
    expect((await publicProfile(db, member.id))?.avatar).toEqual(imageSet(first));
    const response = await fetch(publicUrl(first, "w150"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");

    // The seller's avatar on a listing page (API032).
    const listing = await fixtureListing(member.id, { title: "إعلان بصورة البائع" });
    expect((await publicListing(db, listing))?.seller.avatar).toEqual(imageSet(first));

    // A new avatar: the old one is detached for 24 hours (RET01) and its copies go.
    const second = await readyAvatar(db, member.identity);
    expect(await save(member, second)).toMatchObject({ status: 200 });
    const detached = await dbPool().query<{ detached: boolean; hours: number }>(
      `select detached_at is not null as detached,
              round(extract(epoch from expires_at - detached_at) / 3600)::int as hours
         from public.media_asset where id = $1`,
      [first],
    );
    expect(detached.rows[0]).toEqual({ detached: true, hours: 24 });
    const jobs = await avatarJobs(member.id);
    expect(jobs.at(-1)?.payload).toEqual({ profile_id: member.id, detached_media_id: first });
    const swap = await runAvatarPublish(member.id, first);
    assertRan(swap);
    expect(swap.result).toEqual({ copied: 3, removed: 3 });
    expect(await publicFiles(first)).toEqual([false, false, false, false]);
    expect(await publicRowCount(first)).toBe("0");
    expect(await publicFiles(second)).toEqual([true, true, true, false]);
    expect((await publicProfile(db, member.id))?.avatar).toEqual(imageSet(second));
  });

  it("DEC71 avatar.publish twice leaves one set of public copies", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    assertRan(await runAvatarPublish(member.id));
    const again = await runAvatarPublish(member.id);
    assertRan(again);
    expect(again.result).toEqual({ copied: 3, removed: 0 });
    expect(await publicRowCount(avatar)).toBe("3");
    expect(await publicFiles(avatar)).toEqual([true, true, true, false]);
  });

  it("DEC88 removing the avatar: null detaches it and the initial comes back", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    assertRan(await runAvatarPublish(member.id));
    expect(await save(member, null)).toMatchObject({ status: 200 });
    expect(await currentAvatar(member.id)).toBeNull();
    // The initial at once, before the sync removes the files.
    expect((await publicProfile(db, member.id))?.avatar).toBeNull();
    const run = await runAvatarPublish(member.id, avatar);
    assertRan(run);
    expect(run.result).toEqual({ copied: 0, removed: 3 });
    expect(await publicFiles(avatar)).toEqual([false, false, false, false]);
    expect(await publicRowCount(avatar)).toBe("0");
    expect((await account(member)).avatarPending).toBe(false);
  });

  it("DEC88 the same avatar again changes nothing and is not counted", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    const version = await profileVersion(member.id);
    const jobs = (await avatarJobs(member.id)).length;
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    expect(await profileVersion(member.id)).toBe(version);
    expect((await avatarJobs(member.id)).length).toBe(jobs);
  });

  it("DEC88 hiding the profile removes the public copies and showing it again restores them", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    assertRan(await runAvatarPublish(member.id));
    const before = (await avatarJobs(member.id)).length;

    await changeMember(
      member.id,
      "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1",
    );
    const hidden = await avatarJobs(member.id);
    expect(hidden.length).toBe(before + 1);
    expect(hidden.at(-1)?.dedupe_key).toMatch(
      new RegExp(`^avatar\\.publish:${member.id}:visibility:\\d+$`),
    );
    const removal = await runAvatarPublish(member.id);
    assertRan(removal);
    expect(removal.result).toEqual({ copied: 0, removed: 3 });
    expect(await publicFiles(avatar)).toEqual([false, false, false, false]);
    expect(await publicRowCount(avatar)).toBe("0");

    await changeMember(
      member.id,
      "update public.account_control set status = 'active', suspended_until = null where user_id = $1",
    );
    expect((await avatarJobs(member.id)).length).toBe(before + 2);
    const restore = await runAvatarPublish(member.id);
    assertRan(restore);
    expect(restore.result).toEqual({ copied: 3, removed: 0 });
    expect(await publicRowCount(avatar)).toBe("3");
    expect((await publicProfile(db, member.id))?.avatar).toEqual(imageSet(avatar));
  });

  it("DEC88 media.cleanup removes the public copies a deleted image still has", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    assertRan(await runAvatarPublish(member.id));
    // The avatar is removed and its sync never runs; then its 24 hours pass (RET01).
    expect(await save(member, null)).toMatchObject({ status: 200 });
    await dbPool().query(
      "update public.media_asset set expires_at = now() - interval '1 minute' where id = $1",
      [avatar],
    );
    const result = await runMediaCleanup();
    expect(Number(result.unpublished)).toBeGreaterThanOrEqual(1);
    expect(await publicRowCount(avatar)).toBe("0");
    expect(await publicFiles(avatar)).toEqual([false, false, false, false]);
  });
});

describe("DEC77: the avatar worker reads", () => {
  it("DEC77 app.avatar_unpublish_files(): a member's identity changes nothing", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    assertRan(await runAvatarPublish(member.id));
    expect(await save(member, null)).toMatchObject({ status: 200 });
    // As the worker: the detached avatar's three keys, whatever session the web app holds.
    const keys = await scalar<string>(
      dbPool(),
      "select count(*)::text from app.avatar_unpublish_files($1, $2)",
      [member.id, avatar],
    );
    expect(keys).toBe("3");
  });

  it("DEC77 app.avatar_unpublish_files(): a guest reads the keys of avatars no longer eligible only", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    // The current, eligible avatar is not listed.
    expect(
      await scalar<string>(
        dbPool(),
        "select count(*)::text from app.avatar_unpublish_files($1, null)",
        [member.id],
      ),
    ).toBe("0");
  });

  it("DEC77 app.avatar_publish_files(): a member's identity changes nothing", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    expect(
      await scalar<string>(dbPool(), "select count(*)::text from app.avatar_publish_files($1)", [
        member.id,
      ]),
    ).toBe("3");
  });

  it("DEC77 app.avatar_publish_files(): a guest reads the files of an eligible avatar only", async () => {
    const member = await newMember();
    const avatar = await readyAvatar(db, member.identity);
    expect(await save(member, avatar)).toMatchObject({ status: 200 });
    await changeMember(
      member.id,
      "update public.account_control set deletion_requested_at = now() where user_id = $1",
    );
    expect(
      await scalar<string>(dbPool(), "select count(*)::text from app.avatar_publish_files($1)", [
        member.id,
      ]),
    ).toBe("0");
  });

  it("DEC77 app.media_public_leftovers(): a member's identity changes nothing", async () => {
    const leftovers = await scalar<string>(
      dbPool(),
      `select count(*)::text from app.media_public_leftovers(500) l
         join public.media_asset a on a.id = l.media_id
        where a.status <> 'deleted'`,
    );
    expect(leftovers).toBe("0");
  });

  it("DEC77 app.media_public_leftovers(): a guest reads the public keys of deleted images only", async () => {
    const leftovers = await scalar<string>(
      dbPool(),
      `select count(*)::text from app.media_public_leftovers(500) l
         join public.media_derivative d on d.media_id = l.media_id and d.object_key = l.object_key
        where d.visibility <> 'public'`,
    );
    expect(leftovers).toBe("0");
  });
});
