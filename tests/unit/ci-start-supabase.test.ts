// After m2 (owner, 12 December 2026): scripts/ci-start-supabase.sh checks the host ports the local
// stack publishes before `supabase start` (the CI failure was port 54322 already in use). Its
// REQUIRED_PORTS must be the ports of the services CI starts: every enabled service with a host
// port in packages/db/supabase/config.toml, without Studio (excluded by -x in CI).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";
import { describe, expect, it } from "vitest";
import { CONFIG_TOML, REPO_ROOT } from "../../scripts/local-supabase.ts";

const SCRIPT = readFileSync(join(REPO_ROOT, "scripts", "ci-start-supabase.sh"), "utf8");

type Section = { enabled?: boolean; port?: number; [key: string]: unknown };

function scriptPorts(): number[] {
  const match = /^REQUIRED_PORTS=\(([^)]*)\)$/m.exec(SCRIPT);
  if (match?.[1] === undefined) throw new Error("REQUIRED_PORTS not found");
  return match[1].trim().split(/\s+/).map(Number);
}

function configPorts(): number[] {
  const config = parse(readFileSync(CONFIG_TOML, "utf8")) as Record<string, Section>;
  const excluded = new Set(
    (/^EXCLUDED="([^"]*)"$/m.exec(SCRIPT)?.[1] ?? "").split(",").filter((name) => name !== ""),
  );
  const ports: number[] = [];
  for (const [name, section] of Object.entries(config)) {
    if (excluded.has(name) || typeof section.port !== "number") continue;
    // [db] has no enabled flag: the database always starts.
    if (section.enabled === false) continue;
    ports.push(section.port);
  }
  const pooler = config.db?.pooler as Section | undefined;
  if (pooler?.enabled === true && typeof pooler.port === "number") ports.push(pooler.port);
  return ports.sort((a, b) => a - b);
}

describe("CI: the Supabase start checks the ports the stack publishes (m2, owner)", () => {
  it("REQUIRED_PORTS equals the enabled services' host ports of config.toml, Studio excluded", () => {
    expect(scriptPorts().sort((a, b) => a - b)).toEqual(configPorts());
    expect(scriptPorts()).toContain(54322);
  });

  it("checks and frees the ports before each attempt, and warns clearly when one stays busy", () => {
    expect(SCRIPT.match(/^free_ports \|\| true$/gm)).toHaveLength(2);
    expect(SCRIPT).toContain("ss -Hltnp");
    expect(SCRIPT).toContain("::warning title=Start local Supabase::port ${port} is still in use");
    // No alternative ports for now (owner decision).
    expect(SCRIPT).not.toMatch(/55\d{3}/);
  });
});
