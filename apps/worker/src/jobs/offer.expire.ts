// Task 5.5 (DEC15, DEC71, DEC93 a): every 15 minutes, write the expiry of the pending offers whose
// 72 hours have passed. app.expire_offers() marks one batch expired and notifies both parties
// in-app (offer.expired, no email). The reads and writes already treat such an offer as expired
// from expires_at on, so this only makes the state lasting.
// DEC71: idempotent. A repeated run finds nothing left, and the notification's dedupe key (the
// offer) keeps one notice per party.
import { z } from "zod";
import { defineJob } from "../job.ts";

export const OFFER_EXPIRE_BATCH = 500;
const MAX_BATCHES = 20;

export const offerExpire = defineJob({
  kind: "offer.expire",
  payload: z.strictObject({}),
  timeoutMs: 2 * 60_000,
  async run(_payload, { db, signal }) {
    let expired = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const result = await db.query<{ expired: number }>(
        "select app.expire_offers($1) as expired",
        [OFFER_EXPIRE_BATCH],
      );
      const count = result.rows[0]?.expired ?? 0;
      expired += count;
      if (count < OFFER_EXPIRE_BATCH) break;
    }
    return { expired };
  },
});
