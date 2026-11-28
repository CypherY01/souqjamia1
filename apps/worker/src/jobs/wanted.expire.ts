// Task 4.6 (BR37, DEC71, DEC87): every 15 minutes, close the wanted requests whose end has come.
// app.expire_wanted_requests() closes one batch with expired as the reason and expires_at as the
// closure, and notifies each requester in-app (wanted.expired). The reads already show such a
// request as closed from expires_at on, so this only makes the state lasting.
// DEC71: idempotent. A repeated run finds nothing left to close, and the notification's dedupe key
// (the request and its end) keeps one notice per end.
import { z } from "zod";
import { defineJob } from "../job.ts";

export const EXPIRE_BATCH = 500;
const MAX_BATCHES = 20;

export const wantedExpire = defineJob({
  kind: "wanted.expire",
  payload: z.strictObject({}),
  timeoutMs: 2 * 60_000,
  async run(_payload, { db, signal }) {
    let closed = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const result = await db.query<{ closed: number }>(
        "select app.expire_wanted_requests($1) as closed",
        [EXPIRE_BATCH],
      );
      const count = result.rows[0]?.closed ?? 0;
      closed += count;
      if (count < EXPIRE_BATCH) break;
    }
    return { closed };
  },
});
