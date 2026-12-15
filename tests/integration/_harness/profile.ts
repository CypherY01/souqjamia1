// Task 4.7: the public profile and the avatar with the real server code (lib/profile/public.ts,
// lib/account/profile.ts), the real upload pipeline and the worker's avatar.publish handler.
import { inject } from "vitest";
import type { Identity } from "../../../apps/web/lib/auth/identity.ts";
import { updateProfile } from "../../../apps/web/lib/account/profile.ts";
import type { AppDb } from "../../../apps/web/lib/db/app-client.ts";
import {
  readProfileListings,
  readProfilePage,
  readProfileReviews,
  readPublicProfile,
  type ProfileListingStatus,
  type ProfileTab,
} from "../../../apps/web/lib/profile/public.ts";
import { createAvatarPublish } from "../../../apps/worker/src/jobs/avatar.publish.ts";
import type { StorageFactory } from "../../../apps/worker/src/jobs/image.process.ts";
import { png } from "../../fixtures/images/index.ts";
import { outcome, type Outcome } from "./auth-flow.ts";
import { dbPool, scalar } from "./db.ts";
import { readContext } from "./market.ts";
import {
  assertRan,
  realStorage,
  runImageProcess,
  trace,
  uploadImage,
  type JobRun,
} from "./storage.ts";
import { captureLogger, workerPool } from "./worker.ts";

/** One processed avatar-purpose image of the member, ready to save. */
export async function readyAvatar(db: AppDb, identity: Identity): Promise<string> {
  const bytes = await png(300, 400);
  const { id } = await uploadImage(db, identity, bytes, "image/png", {
    purpose: "avatar",
    width: 300,
    height: 400,
  });
  assertRan(await runImageProcess(id));
  return id;
}

export function profileVersion(memberId: string): Promise<number> {
  return scalar<number>(dbPool(), "select version from public.profile where id = $1", [memberId]);
}

export function currentAvatar(memberId: string): Promise<string | null> {
  return scalar<string | null>(
    dbPool(),
    "select avatar_id::text from public.profile where id = $1",
    [memberId],
  );
}

function patchRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/profile/me", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** API016 as the route runs it. `version` defaults to the profile's current one. */
export async function patchProfile(
  db: AppDb,
  identity: Identity | null,
  memberId: string,
  body: Record<string, unknown>,
): Promise<Outcome> {
  const expected = body.expected_version ?? (await profileVersion(memberId));
  return outcome(async () => {
    const { me } = await updateProfile(patchRequest({ ...body, expected_version: expected }), {
      db,
      traceId: trace(),
      identity: () => Promise.resolve(identity),
      supabaseUrl: inject("stack").apiUrl,
    });
    return Response.json({ data: me });
  });
}

/** DEC78 counts every successful edit; this lets a test save more than ten in an hour. */
export async function resetDec78(memberId: string): Promise<void> {
  await dbPool().query(
    `delete from app.rate_limit_bucket
      where scope = 'DEC78:hour' and key_hash = sha256(convert_to($1::text, 'UTF8'))`,
    [memberId],
  );
}

/** Runs one avatar.publish job with the worker's role. */
export async function runAvatarPublish(
  profileId: string,
  detachedMediaId?: string,
  storage: StorageFactory = realStorage,
): Promise<JobRun> {
  const logs = captureLogger();
  const pool = workerPool();
  const job = createAvatarPublish(storage);
  try {
    const result = await job.run(
      job.payload.parse({
        profile_id: profileId,
        ...(detachedMediaId === undefined ? {} : { detached_media_id: detachedMediaId }),
      }),
      {
        jobId: "0",
        attempt: 1,
        idempotencyKey: `job:test-avatar-${profileId}`,
        signal: new AbortController().signal,
        db: pool,
      },
    );
    return { result: result ?? {}, lines: logs.lines };
  } catch (error) {
    return { error, lines: logs.lines };
  } finally {
    await pool.end();
  }
}

/** The avatar.publish jobs queued for a profile, oldest first. */
export async function avatarJobs(
  profileId: string,
): Promise<{ dedupe_key: string; payload: Record<string, unknown> }[]> {
  const result = await dbPool().query<{ dedupe_key: string; payload: Record<string, unknown> }>(
    `select dedupe_key, payload from app.job
      where kind = 'avatar.publish' and payload ->> 'profile_id' = $1
      order by id`,
    [profileId],
  );
  return result.rows;
}

/** The live public rows of an image. */
export function publicRowCount(mediaId: string): Promise<string> {
  return scalar<string>(
    dbPool(),
    `select count(*)::text from public.media_derivative
      where media_id = $1 and visibility = 'public' and deleted_at is null`,
    [mediaId],
  );
}

type Claims = Readonly<Record<string, unknown>> | null;

export function publicProfile(db: AppDb, id: string, claims: Claims = null) {
  return readPublicProfile(readContext(db, claims), id);
}

export function profileListings(
  db: AppDb,
  id: string,
  status: ProfileListingStatus,
  cursor: string | null,
  limit: number,
  claims: Claims = null,
) {
  return readProfileListings(readContext(db, claims), id, { status, cursor, limit });
}

export function profileReviews(
  db: AppDb,
  id: string,
  cursor: string | null = null,
  limit = 20,
  claims: Claims = null,
) {
  return readProfileReviews(readContext(db, claims), id, { cursor, limit });
}

export function profilePage(db: AppDb, id: string, tab: ProfileTab, claims: Claims = null) {
  return readProfilePage(readContext(db, claims), id, tab, null, 20);
}

/**
 * Archives the active fixture listings of these sellers, so they leave the local market (task
 * 4.3). Sold ones are not in the market and stay as they are.
 */
export async function archiveListingsOf(sellerIds: readonly string[]): Promise<void> {
  await dbPool().query(
    `update public.listing
        set status = 'archived', previous_status = 'active', archive_reason = 'owner',
            archived_at = now()
      where seller_id = any($1::uuid[]) and status = 'active'`,
    [sellerIds],
  );
}
