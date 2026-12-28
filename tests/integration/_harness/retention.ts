// Task 8.1 (DEC119): the retention jobs in the tests. A run over every row of a type is always
// rolled back: the local database may hold rows of other tests or of the owner's review. Only the
// purge of one row a test made is committed.
import type pg from "pg";
import type { JobResult } from "../../../apps/worker/src/job.ts";
import { createAccountPurge } from "../../../apps/worker/src/jobs/account.purge.ts";
import { createRetentionPurge } from "../../../apps/worker/src/jobs/retention.purge.ts";
import type { RetentionSettings } from "../../../apps/worker/src/retention/types.ts";
import { rolledBack, scalar } from "./db.ts";
import { setClock } from "./clock.ts";
import { captureLogger, type LogLine } from "./worker.ts";

export const DAY = 86_400_000;

export type DueFunction =
  | "due_conversations"
  | "due_sold"
  | "due_listings"
  | "due_wanted"
  | "due_deals"
  | "due_reports"
  | "due_accounts";

/** Whether the one row is due at `at`, by the predicate the count and the deletion use. */
export function dueAt(fn: DueFunction, id: string, at: Date): Promise<boolean> {
  return rolledBack(async (client) => {
    await setClock(client, at);
    return scalar<boolean>(
      client,
      `select exists (select 1 from app.${fn}(app.app_now(), $1::uuid))`,
      [id],
    );
  });
}

export interface RetentionRow {
  due: number;
  deleted: number;
  skipped: number;
  over_limit: boolean;
}

export async function retention(
  client: pg.ClientBase,
  type: string,
  limit: number,
  remove: boolean,
): Promise<RetentionRow> {
  const result = await client.query<RetentionRow>(
    "select due, deleted, skipped, over_limit from app.retention_purge($1, $2, $3)",
    [type, limit, remove],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error("no row");
  return row;
}

/** Runs a whole job inside the caller's transaction, as souq_worker. */
export async function runRetentionJob(
  client: pg.PoolClient,
  job: "account.purge" | "retention.purge",
  settings: RetentionSettings,
): Promise<{ result: JobResult; lines: LogLine[] }> {
  const logs = captureLogger();
  const definition =
    job === "account.purge"
      ? createAccountPurge(() => settings, logs.logger)
      : createRetentionPurge(() => settings, logs.logger);
  await client.query("set local role souq_worker");
  try {
    const result = await definition.run(definition.payload.parse({}), {
      jobId: "0",
      attempt: 1,
      idempotencyKey: "job:test-retention",
      signal: new AbortController().signal,
      db: client,
    });
    return { result: result ?? {}, lines: logs.lines };
  } finally {
    await client.query("reset role");
  }
}
