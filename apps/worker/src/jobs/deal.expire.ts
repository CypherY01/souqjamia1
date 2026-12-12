// Task 6.1 (DEC16, DEC71, DEC106 g): every 15 minutes, write the cancellation of the pending deals
// whose seven days have passed (reason timeout). app.expire_deals() marks one batch cancelled and
// notifies both parties in-app (deal.expired, no email). The reads and writes already treat such a
// deal as cancelled from expires_at on, so this only makes the state lasting.
// DEC71: idempotent. A repeated run finds nothing left, and the notification's dedupe key (the
// deal) keeps one notice per party.
import { z } from "zod";
import { defineJob } from "../job.ts";

export const DEAL_EXPIRE_BATCH = 500;
const MAX_BATCHES = 20;

export const dealExpire = defineJob({
  kind: "deal.expire",
  payload: z.strictObject({}),
  timeoutMs: 2 * 60_000,
  async run(_payload, { db, signal }) {
    let expired = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const result = await db.query<{ expired: number }>("select app.expire_deals($1) as expired", [
        DEAL_EXPIRE_BATCH,
      ]);
      const count = result.rows[0]?.expired ?? 0;
      expired += count;
      if (count < DEAL_EXPIRE_BATCH) break;
    }
    return { expired };
  },
});
