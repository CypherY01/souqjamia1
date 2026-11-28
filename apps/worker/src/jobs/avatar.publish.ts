// Task 4.7 (DEC54, DEC88 item b, SEC08, DEC71): the public copies of a member's avatar follow
// the profile, as media.publish does for a listing. Queued by API016 when the avatar changes
// (with the image it detached, dedupe key avatar.publish:<profile>:<version>), and by a trigger
// when the profile is hidden (suspension, ban, deletion request) or shown again.
//  1. app.avatar_unpublish_files(): the fixed public keys of the member's avatars in scope that
//     are not eligible (the current one, the detached one, any with live public rows). Removed; a
//     missing file is a success.
//  2. app.avatar_unpublished() with the images removed: their public rows are marked deleted,
//     and the keys of those that became eligible meanwhile come back: they are copied again.
//  3. app.avatar_publish_files(): the current avatar's private w150, w600 and w1200, if it is
//     eligible, copied inside Storage to the same fixed key in media-public. The master never.
//  4. app.avatar_published() checks the profile again under its lock and records the public rows.
//     If the profile changed meanwhile, nothing is recorded and the listed copies are removed.
// Each step decides from the state at that moment, so jobs in any order end with what the
// current state allows. Logs carry the counts only.
import { MEDIA_BUCKETS } from "@souq/domain";
import { z } from "zod";
import { defineJob, type JobResult } from "../job.ts";
import { createMediaStorage, storageSettings } from "../media/storage.ts";
import type { StorageFactory } from "./image.process.ts";

interface KeyRow {
  object_key: string;
}

const defaultStorage: StorageFactory = (signal) => createMediaStorage(storageSettings(), signal);

export function createAvatarPublish(storageFactory: StorageFactory = defaultStorage) {
  return defineJob({
    kind: "avatar.publish",
    payload: z.strictObject({
      profile_id: z.uuid(),
      detached_media_id: z.uuid().optional(),
    }),
    timeoutMs: 60_000,
    async run({ profile_id, detached_media_id }, { db, signal }): Promise<JobResult> {
      let storage: ReturnType<StorageFactory> | null = null;
      const store = () => (storage ??= storageFactory(signal));
      let copied = 0;
      let removed = 0;

      const stale = await db.query<KeyRow & { media_id: string }>(
        "select media_id, object_key from app.avatar_unpublish_files($1, $2::uuid)",
        [profile_id, detached_media_id ?? null],
      );
      if (stale.rows.length > 0) {
        await store().remove(
          MEDIA_BUCKETS.public,
          stale.rows.map((row) => row.object_key),
        );
        removed += stale.rows.length;
        const again = await db.query<KeyRow>(
          "select object_key from app.avatar_unpublished($1::uuid[])",
          [[...new Set(stale.rows.map((row) => row.media_id))]],
        );
        for (const row of again.rows) {
          signal.throwIfAborted();
          await store().copy(
            MEDIA_BUCKETS.private,
            row.object_key,
            MEDIA_BUCKETS.public,
            row.object_key,
          );
          copied += 1;
        }
      }

      const files = await db.query<KeyRow & { media_id: string }>(
        "select media_id, object_key from app.avatar_publish_files($1)",
        [profile_id],
      );
      const media = files.rows[0]?.media_id;
      if (media === undefined) return { copied, removed };
      for (const file of files.rows) {
        signal.throwIfAborted();
        await store().copy(
          MEDIA_BUCKETS.private,
          file.object_key,
          MEDIA_BUCKETS.public,
          file.object_key,
        );
        copied += 1;
      }
      const after = await db.query<KeyRow>("select object_key from app.avatar_published($1, $2)", [
        profile_id,
        media,
      ]);
      if (after.rows.length > 0) {
        await store().remove(
          MEDIA_BUCKETS.public,
          after.rows.map((row) => row.object_key),
        );
        removed += after.rows.length;
      }
      return { copied, removed };
    },
  });
}

export const avatarPublish = createAvatarPublish();
