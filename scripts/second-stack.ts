// Task 8.2 (TC60): a second local Supabase, separate from the owner's: another project name, other
// ports (55321...), its own containers and volumes, in a temporary folder. The restore drill loads
// backups into it, and the integration tests can run on it (SOUQ_STACK_DIR). Local only.
//   node scripts/second-stack.ts start    prints the folder for SOUQ_STACK_DIR
//   node scripts/second-stack.ts stop     deletes its containers, volumes and folder
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DB_DIR, readLocalStack, supabaseCli, type LocalStack } from "./local-supabase.ts";

export const SECOND_PROJECT = "souqjamia1-second";
export const SECOND_DIR = join(tmpdir(), SECOND_PROJECT);
const MIGRATIONS = join(SECOND_DIR, "supabase", "migrations");

function cli(args: readonly string[], fatal = true): void {
  const result = spawnSync(process.execPath, [supabaseCli(), ...args], {
    cwd: SECOND_DIR,
    encoding: "utf8",
  });
  if (fatal && result.status !== 0) {
    // The last lines only, without any key the CLI prints.
    const tail = result.stderr.trim().split("\n").slice(-5).join("\n");
    throw new Error(
      `supabase ${args[0] ?? ""} failed:\n${tail.replace(/sb_\w+|eyJ\S+/g, "[key]")}`,
    );
  }
}

/** The project's configuration with another name and other ports. */
export function secondConfig(config: string): string {
  return config
    .replace(/^project_id = .*$/m, `project_id = "${SECOND_PROJECT}"`)
    .replace(/^((?:shadow_)?port = )54(3\d\d)$/gm, "$155$2");
}

function containers(): string[] {
  const label = `label=com.supabase.cli.project=${SECOND_PROJECT}`;
  const list = (args: string[]) =>
    spawnSync("docker", [...args, "--filter", label], { encoding: "utf8" })
      .stdout.split("\n")
      .filter((line) => line !== "");
  return [...list(["ps", "-aq"]), ...list(["volume", "ls", "-q"])];
}

/** Applies the migrations up to `last` (all of them without it) that are not applied yet. */
export function migrateSecond(last = "99999999999999"): void {
  cpSync(join(DB_DIR, "supabase", "migrations"), MIGRATIONS, { recursive: true });
  for (const file of readdirSync(MIGRATIONS)) {
    if (file.slice(0, 14) > last) rmSync(join(MIGRATIONS, file));
  }
}

export function applySecond(): void {
  migrateSecond();
  cli(["migration", "up"]);
}

export function startSecond(options: {
  readonly exclude: string;
  readonly lastMigration?: string;
}): LocalStack {
  if (containers().length > 0)
    throw new Error("The second Supabase already exists: stop it first.");
  rmSync(SECOND_DIR, { recursive: true, force: true });
  cpSync(join(DB_DIR, "supabase"), join(SECOND_DIR, "supabase"), {
    recursive: true,
    filter: (path) => !/[\\/]supabase[\\/]\.(temp|branches)/.test(path),
  });
  const config = join(SECOND_DIR, "supabase", "config.toml");
  writeFileSync(config, secondConfig(readFileSync(config, "utf8")));
  migrateSecond(options.lastMigration);
  cli(["start", "-x", options.exclude]);
  return readLocalStack(SECOND_DIR);
}

/** Deletes the second stack, and checks that nothing of it is left. */
export function stopSecond(): void {
  if (existsSync(SECOND_DIR)) cli(["stop", "--no-backup"], false);
  rmSync(SECOND_DIR, { recursive: true, force: true });
  const left = containers();
  if (left.length > 0) throw new Error(`Left of the second Supabase: ${left.join(", ")}`);
}

if (import.meta.main) {
  if (process.argv[2] === "start") {
    startSecond({ exclude: "studio,postgres-meta,imgproxy" });
    // DEC92: as after every start, or the Realtime tests fail on public channels.
    const channels = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "realtime-private.ts")],
      {
        encoding: "utf8",
        env: { ...process.env, SOUQ_STACK_DIR: SECOND_DIR },
      },
    );
    if (channels.status !== 0) throw new Error(channels.stderr);
    console.log(SECOND_DIR);
  } else if (process.argv[2] === "stop") {
    stopSecond();
    console.log("The second Supabase is gone.");
  } else {
    console.error("second-stack: start or stop");
    process.exitCode = 1;
  }
}
