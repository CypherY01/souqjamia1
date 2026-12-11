// DEC92 (task 5.4) and m2 (owner, 12 December 2026): local Realtime takes private channels only.
// `supabase db reset` brings Realtime back to accepting public channels (realtime.test.ts «DEC92
// item f» failed after a reset), so every root command that starts or resets the stack ends with
// scripts/realtime-private.ts: db:start and db:reset run it, db:restart and db:e2e import it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../../scripts/local-supabase.ts";

const scripts = (
  JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  }
).scripts;

describe("DEC92: every start or reset of the local stack leaves Realtime private-only", () => {
  it.each(["db:start", "db:reset"])("%s ends with scripts/realtime-private.ts", (name) => {
    expect(scripts[name]).toMatch(/&& node scripts\/realtime-private\.ts$/);
  });

  it.each(["db:restart", "db:e2e"])("%s runs scripts/db-restart.ts, which applies it", (name) => {
    expect(scripts[name]).toMatch(/^node scripts\/db-restart\.ts/);
    const restart = readFileSync(join(REPO_ROOT, "scripts", "db-restart.ts"), "utf8");
    expect(restart).toContain('from "./realtime-private.ts"');
    expect(restart).toMatch(/^privateOnly\(\);$/m);
  });
});
