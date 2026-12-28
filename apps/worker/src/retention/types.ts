// Task 8.1 (DEC119): the types app.retention_purge() knows, and how many rows one run may delete.
// - stop: with more due than the limit, nothing of the type is deleted and retention.over_limit is
//   logged. A sudden rise is a sign of a defect, and deleting in parts would finish it quietly.
// - batch: many rows are normal, so they go in batches with no stop.
import type { JobContext } from "../job.ts";
import type { Logger } from "../loop.ts";

export type RetentionMode = "count" | "delete";

export interface RetentionSettings {
  readonly mode: RetentionMode;
  /** RETENTION_LIMIT: one limit in place of every type's own. */
  readonly limit?: number | undefined;
}

export const ACCOUNT_LIMIT = 20;

/** In this order: a conversation leaves before the contents and deals it refers to. */
export const STOP_LIMITS = {
  conversations: 200,
  sold: 200,
  deals: 200,
  contents: 200,
  reports: 50,
} as const;

export const BATCH_TYPES = [
  "notifications",
  "moderation_log",
  "rate_limits",
  "idempotency",
  "jobs",
  "admin_sessions",
  "auth_log",
] as const;

export const BATCH_SIZE = 5_000;
export const MAX_BATCHES = 20;

export interface TypeResult {
  due: number;
  deleted: number;
  skipped: number;
  over_limit: boolean;
}

type Queryable = Pick<JobContext["db"], "query">;

export async function purgeType(
  db: Queryable,
  type: string,
  limit: number,
  remove: boolean,
): Promise<TypeResult> {
  const result = await db.query<TypeResult>(
    "select due, deleted, skipped, over_limit from app.retention_purge($1, $2, $3)",
    [type, limit, remove],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error("app.retention_purge returned no row");
  return row;
}

/** Counts only: no name, address or text, and no identifier. */
export function logType(
  logger: Logger,
  type: string,
  mode: RetentionMode,
  limit: number | null,
  result: TypeResult,
): void {
  const { due, deleted, skipped } = result;
  if (result.over_limit) {
    logger.error("retention.over_limit", { type, mode, due, limit });
    return;
  }
  logger.info("retention.type", { type, mode, due, deleted, skipped });
}
