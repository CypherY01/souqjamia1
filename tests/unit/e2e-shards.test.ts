// Task 5.7 (item 0a): every E2E file runs in exactly one CI shard (tests/e2e/shards.ts), and CI
// selects the shard through E2E_SHARD, not Playwright's count-based --shard.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { E2E_SHARDS, shardTestMatch } from "../e2e/shards.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = join(HERE, "..", "e2e");
const specs = readdirSync(E2E)
  .filter((name) => name.endsWith(".spec.ts"))
  .sort();

describe("E2E shards", () => {
  it("lists every spec file exactly once, and no file that does not exist", () => {
    const listed = [...E2E_SHARDS["1"], ...E2E_SHARDS["2"]];
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(specs);
  });

  it("selects one shard with E2E_SHARD, every file without it, and refuses another value", () => {
    expect(shardTestMatch(undefined)).toBe("**/*.spec.ts");
    expect(shardTestMatch("")).toBe("**/*.spec.ts");
    expect(shardTestMatch("2")).toEqual(E2E_SHARDS["2"].map((file) => `**/${file}`));
    expect(() => shardTestMatch("3")).toThrow(/E2E_SHARD/);
  });

  it("CI runs each shard by E2E_SHARD, not by --shard", () => {
    const ci = readFileSync(join(HERE, "..", "..", ".github", "workflows", "ci.yml"), "utf8");
    expect(ci).toContain("E2E_SHARD: ${{ matrix.shard }}");
    expect(ci).not.toMatch(/--shard=/);
  });
});
