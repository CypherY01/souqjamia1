// Task 8.1 (chapter 10, NFR15, DEC119, DEC71): every day, delete what has passed its retention
// period (retention/types.ts, app.retention_purge()). Each type is its own transaction, so one
// that fails does not stop the others; the job then fails and is retried.
//  - RETENTION_MODE=count: nothing is deleted, the numbers are logged.
//  - A type with a stop and more due than its limit: nothing of it is deleted, and
//    retention.over_limit is logged.
// DEC71: a repeated run finds nothing left.
import { log } from "@souq/log";
import { z } from "zod";
import { defineJob, type JobResult } from "../job.ts";
import type { Logger } from "../loop.ts";
import { retentionSettings } from "../retention/settings.ts";
import {
  BATCH_SIZE,
  BATCH_TYPES,
  logType,
  MAX_BATCHES,
  purgeType,
  STOP_LIMITS,
  type RetentionSettings,
} from "../retention/types.ts";

export function createRetentionPurge(
  settings: () => RetentionSettings = retentionSettings,
  logger: Logger = log,
) {
  return defineJob({
    kind: "retention.purge",
    payload: z.strictObject({}),
    timeoutMs: 4 * 60_000,
    async run(_payload, { db, signal }): Promise<JobResult> {
      const { mode, limit } = settings();
      const remove = mode === "delete";
      let deleted = 0;
      let overLimit = 0;
      let failure: Error | undefined;
      for (const [type, ownLimit] of Object.entries(STOP_LIMITS)) {
        signal.throwIfAborted();
        try {
          const cap = limit ?? ownLimit;
          const result = await purgeType(db, type, cap, remove);
          logType(logger, type, mode, cap, result);
          deleted += result.deleted;
          if (result.over_limit) overLimit += 1;
        } catch (error) {
          failure ??= error instanceof Error ? error : new Error("unknown", { cause: error });
        }
      }
      for (const type of BATCH_TYPES) {
        signal.throwIfAborted();
        try {
          const total = { due: 0, deleted: 0, skipped: 0, over_limit: false };
          for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
            signal.throwIfAborted();
            const result = await purgeType(db, type, BATCH_SIZE, remove);
            if (batch === 0) total.due = result.due;
            total.deleted += result.deleted;
            if (result.deleted < BATCH_SIZE) break;
          }
          logType(logger, type, mode, null, total);
          deleted += total.deleted;
        } catch (error) {
          failure ??= error instanceof Error ? error : new Error("unknown", { cause: error });
        }
      }
      if (failure !== undefined) throw failure;
      return { deleted, over_limit: overLimit };
    },
  });
}

export const retentionPurge = createRetentionPurge();
