// Task 5.6 (DEC71, DEC94 b): every 15 minutes, write the expiry of the unanswered meetup
// proposals whose time has come. The reads and writes already treat such a proposal as expired
// from its time on, so this only makes the state lasting. No notification (SEC11 lists none).
// DEC71: idempotent; a repeated run finds nothing left.
import { z } from "zod";
import { defineJob } from "../job.ts";

export const MEETUP_EXPIRE_BATCH = 500;
const MAX_BATCHES = 20;

export const meetupExpire = defineJob({
  kind: "meetup.expire",
  payload: z.strictObject({}),
  timeoutMs: 2 * 60_000,
  async run(_payload, { db, signal }) {
    let expired = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const result = await db.query<{ expired: number }>(
        "select app.expire_meetups($1) as expired",
        [MEETUP_EXPIRE_BATCH],
      );
      const count = result.rows[0]?.expired ?? 0;
      expired += count;
      if (count < MEETUP_EXPIRE_BATCH) break;
    }
    return { expired };
  },
});
