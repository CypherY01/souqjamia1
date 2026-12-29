// Task 8.2 (TC60, DEC42, DEC119): after a restore and before the site opens, deletes what is due now,
// with the handlers of task 8.1 themselves. The worker's own daily job is not enough: a backup can
// say that today's run is done.
//   pnpm backup:purge               counts, deletes, counts again
//   pnpm backup:purge --limit=500   after checking a type that is over its limit
// The files of deleted images leave with the worker's media.cleanup afterwards.
import pg from "pg";
import type { JobContext } from "../../apps/worker/src/job.ts";
import { createAccountPurge } from "../../apps/worker/src/jobs/account.purge.ts";
import { createRetentionPurge } from "../../apps/worker/src/jobs/retention.purge.ts";
import {
  ACCOUNT_LIMIT,
  BATCH_SIZE,
  BATCH_TYPES,
  purgeType,
  STOP_LIMITS,
} from "../../apps/worker/src/retention/types.ts";
import { ask, useCaFile } from "./ask.ts";
import { clientConfig } from "./dump.ts";

type Counts = ReadonlyMap<string, number>;

/** What is due now, by type. Accounts with a management role are left (DEC119 h). */
async function dueNow(db: JobContext["db"]): Promise<Counts> {
  const accounts = await db.query<{ staff: boolean }>("select staff from app.accounts_due()");
  const due = new Map([["accounts", accounts.rows.filter((row) => !row.staff).length]]);
  for (const type of [...Object.keys(STOP_LIMITS), ...BATCH_TYPES]) {
    due.set(type, (await purgeType(db, type, BATCH_SIZE, false)).due);
  }
  return due;
}

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** Runs both handlers of task 8.1, and returns what was due before and what still is. */
export async function purgeNow(
  db: JobContext["db"],
  limit?: number,
): Promise<{ before: Counts; after: Counts }> {
  const before = await dueNow(db);
  const settings = () => ({ mode: "delete" as const, limit });
  const context: JobContext = {
    jobId: "0",
    attempt: 1,
    idempotencyKey: "backup-purge",
    signal: AbortSignal.timeout(20 * 60_000),
    db,
  };
  await createAccountPurge(settings, quiet).run({}, context);
  await createRetentionPurge(settings, quiet).run({}, context);
  return { before, after: await dueNow(db) };
}

if (import.meta.main) {
  const given = process.argv.find((arg) => arg.startsWith("--limit="))?.slice(8);
  if (
    given !== undefined &&
    !(/^\d{1,5}$/.test(given) && Number(given) >= 1 && Number(given) <= 10_000)
  ) {
    console.error("backup:purge: --limit must be 1 to 10000.");
    process.exit(1);
  }
  const limit = given === undefined ? undefined : Number(given);
  const { databaseUrl, caFile } = await ask(["databaseUrl", "caFile"]);
  useCaFile(caFile);
  const pool = new pg.Pool({ ...clientConfig(databaseUrl), max: 1 });
  try {
    const { before, after } = await purgeNow(pool, limit);
    const limits: Record<string, number> = { accounts: ACCOUNT_LIMIT, ...STOP_LIMITS };
    let left = 0;
    for (const [type, due] of before) {
      const still = after.get(type) ?? 0;
      const over = still > (limit ?? limits[type] ?? Infinity) ? "   OVER LIMIT" : "";
      left += still;
      console.log(`${type.padEnd(16)} due ${String(due)}, left ${String(still)}${over}`);
    }
    if (left > 0) {
      console.error("DO NOT OPEN THE SITE: something is still due.");
      process.exitCode = 1;
    } else console.log("OK: nothing is due.");
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    console.error(`backup:purge: failed ${typeof code === "string" ? code : ""}. Do not open.`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
