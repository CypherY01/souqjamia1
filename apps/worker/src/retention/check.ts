// pnpm retention:check (task 8.1, DEC119): prints how much of each type is due now, and deletes
// nothing: it only calls the counting side of the same functions, whatever RETENTION_MODE says.
import { createPool } from "../db.ts";
import { loadWorkerEnv } from "../env.ts";
import { ACCOUNT_LIMIT, BATCH_SIZE, BATCH_TYPES, purgeType, STOP_LIMITS } from "./types.ts";

const env = loadWorkerEnv();
const pool = createPool(env.DATABASE_URL, env.DATABASE_CA_CERT);

function print(type: string, due: number, limit: number | null): void {
  const over = limit !== null && due > limit ? "   OVER LIMIT" : "";
  process.stdout.write(
    `${type.padEnd(16)}${String(due).padStart(8)}${limit === null ? "" : `   limit ${String(limit)}`}${over}\n`,
  );
}

try {
  const accounts = await pool.query<{ staff: boolean }>("select staff from app.accounts_due()");
  const due = accounts.rows.filter((row) => !row.staff).length;
  print("accounts", due, env.RETENTION_LIMIT ?? ACCOUNT_LIMIT);
  for (const [type, ownLimit] of Object.entries(STOP_LIMITS)) {
    const limit = env.RETENTION_LIMIT ?? ownLimit;
    print(type, (await purgeType(pool, type, limit, false)).due, limit);
  }
  for (const type of BATCH_TYPES) {
    print(type, (await purgeType(pool, type, BATCH_SIZE, false)).due, null);
  }
  process.stdout.write(
    `Nothing was deleted. RETENTION_MODE=${env.RETENTION_MODE}. Passed over for a management role: ${String(accounts.rows.length - due)}.\n`,
  );
} finally {
  await pool.end();
}
