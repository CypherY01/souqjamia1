// Task 5.6 (SEC11, DEC71, DEC94 g): every 5 minutes, the reminder two hours before an accepted
// meeting, to both parties, only when it was accepted before that point. app.meetup_reminders()
// reads the current state at each run, and the notification's dedupe key keeps one reminder per
// party (DEC71: idempotent). The text is fixed: no name, place or time (BR38).
import { z } from "zod";
import { defineJob } from "../job.ts";

export const MEETUP_REMIND_BATCH = 500;
const MAX_BATCHES = 20;

export const meetupRemind = defineJob({
  kind: "meetup.remind",
  payload: z.strictObject({}),
  timeoutMs: 2 * 60_000,
  async run(_payload, { db, signal }) {
    let reminded = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const result = await db.query<{ reminded: number }>(
        "select app.meetup_reminders($1) as reminded",
        [MEETUP_REMIND_BATCH],
      );
      const count = result.rows[0]?.reminded ?? 0;
      reminded += count;
      if (count < MEETUP_REMIND_BATCH) break;
    }
    return { reminded };
  },
});
