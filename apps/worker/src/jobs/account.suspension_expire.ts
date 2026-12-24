// Task 7.4 (FR78, DEC71, DEC112 b, DEC114 y): every 15 minutes, end the suspensions whose time has
// come. app.expire_suspensions() makes one batch active again, so the member's profile, listings
// and requests show again (unless they await deletion, DEC41), and notifies each member in-app
// (moderation.suspension_ended). The member's rights came back at the end itself; this only makes
// the state lasting.
// DEC71: idempotent. A repeated run finds nothing left to end, and the notification's dedupe key
// (the member and the end) keeps one notice per suspension.
import { z } from "zod";
import { defineJob } from "../job.ts";

export const SUSPENSION_BATCH = 500;
const MAX_BATCHES = 20;

export const accountSuspensionExpire = defineJob({
  kind: "account.suspension_expire",
  payload: z.strictObject({}),
  timeoutMs: 2 * 60_000,
  async run(_payload, { db, signal }) {
    let ended = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const result = await db.query<{ ended: number }>(
        "select app.expire_suspensions($1) as ended",
        [SUSPENSION_BATCH],
      );
      const count = result.rows[0]?.ended ?? 0;
      ended += count;
      if (count < SUSPENSION_BATCH) break;
    }
    return { ended };
  },
});
