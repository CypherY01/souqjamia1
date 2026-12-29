// Task 8.1 (FR72, DEC41, DEC119, DEC71): every hour, delete for good the accounts whose 30 days
// have passed. app.accounts_due() names them and app.purge_account() deletes each in its own
// transaction, checking the date again under the account's lock: a recovered account is left. The
// files leave after it with avatar.publish, media.publish and media.cleanup.
//  - RETENTION_MODE=count: nothing is deleted, the number is logged.
//  - More due than the limit: nothing is deleted, retention.over_limit is logged.
//  - An account with a live management role is passed over and counted (DEC119 h).
// DEC71: a repeated run finds no account left. One that fails does not stop the others; the job
// then fails and is retried.
import { log } from "@souq/log";
import { z } from "zod";
import { defineJob, type JobResult } from "../job.ts";
import type { Logger } from "../loop.ts";
import { retentionSettings } from "../retention/settings.ts";
import { ACCOUNT_LIMIT, logType, type RetentionSettings } from "../retention/types.ts";

export function createAccountPurge(
  settings: () => RetentionSettings = retentionSettings,
  logger: Logger = log,
) {
  return defineJob({
    kind: "account.purge",
    payload: z.strictObject({}),
    timeoutMs: 4 * 60_000,
    async run(_payload, { db, signal }): Promise<JobResult> {
      const { mode, limit = ACCOUNT_LIMIT } = settings();
      const result = await db.query<{ user_id: string; staff: boolean }>(
        "select user_id, staff from app.accounts_due()",
      );
      const accounts = result.rows.filter((row) => !row.staff);
      const due = accounts.length;
      let skipped = result.rows.length - due;
      const over = due > limit;
      let deleted = 0;
      let failure: Error | undefined;
      if (mode === "delete" && !over) {
        for (const account of accounts) {
          signal.throwIfAborted();
          try {
            const purged = await db.query<{ purged: boolean }>(
              "select app.purge_account($1) as purged",
              [account.user_id],
            );
            if (purged.rows[0]?.purged === true) deleted += 1;
            else skipped += 1;
          } catch (error) {
            failure ??= error instanceof Error ? error : new Error("unknown", { cause: error });
          }
        }
      }
      logType(logger, "accounts", mode, limit, { due, deleted, skipped, over_limit: over });
      if (failure !== undefined) throw failure;
      return { due, deleted, skipped, over_limit: over ? 1 : 0 };
    },
  });
}

export const accountPurge = createAccountPurge();
