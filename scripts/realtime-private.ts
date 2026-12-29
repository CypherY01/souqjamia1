// Task 5.4 (DEC92 item f): only private Realtime channels on the local stack. Every channel we use
// is private and authorized by RLS; a public channel would let anyone with the publishable key
// relay broadcasts through the project. Hosted, this is a dashboard setting (Realtime settings,
// "Allow public access" off, ops/runbooks/secrets.md); locally Realtime keeps it in its own
// tenant row, which it writes again at every start (SEED_SELF_HOST), so this runs after every
// start: pnpm db:start, pnpm db:restart, pnpm db:e2e and CI. Realtime reads the row again within
// about 15 seconds. Local only: it reaches the database container by name.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STACK_DIR } from "./local-supabase.ts";

export function projectId(configText: string): string {
  const id = /^project_id\s*=\s*"([^"]+)"/m.exec(configText)?.[1];
  if (id === undefined) throw new Error("project_id is missing from config.toml");
  return id;
}

export function privateOnly(): void {
  const container = `supabase_db_${projectId(readFileSync(join(STACK_DIR, "supabase", "config.toml"), "utf8"))}`;
  const result = spawnSync(
    "docker",
    [
      "exec",
      container,
      "psql",
      "-U",
      "supabase_admin",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-Atc",
      "update _realtime.tenants set private_only = true returning external_id",
    ],
    { encoding: "utf8" },
  );
  if (result.status !== 0 || result.stdout.trim() === "") {
    console.error(
      `Could not switch local Realtime to private channels only:\n${result.stderr.trim()}`,
    );
    process.exit(1);
  }
  console.log("Local Realtime accepts private channels only (DEC92).");
}

if (import.meta.main) privateOnly();
