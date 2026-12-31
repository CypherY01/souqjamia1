// Task 8.3 (DEC121, SEC06): the two images of Railway use the pinned Node and pnpm, and no secret
// can get into them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), "utf8");

describe.each(["web", "worker"])("DEC121 ops/railway/%s.Dockerfile", (name) => {
  const text = read(`ops/railway/${name}.Dockerfile`);

  it("has the Node of .nvmrc, pinned by digest, and the pnpm of package.json", () => {
    const node = read(".nvmrc").trim().replace(/^v/, "");
    expect(text).toMatch(new RegExp(`^FROM node:${node}-slim@sha256:[0-9a-f]{64}`, "m"));
    const { packageManager } = JSON.parse(read("package.json")) as { packageManager: string };
    expect(text).toContain(`npm install --global ${packageManager}\n`);
  });

  it("takes public values only, and does not run as root", () => {
    const args = [...text.matchAll(/^ARG (\w+)(.*)$/gm)].map(([, arg, value]) => [arg, value]);
    expect(args.every(([arg, value]) => arg?.startsWith("NEXT_PUBLIC_") && value === "")).toBe(
      true,
    );
    expect(args).toHaveLength(name === "web" ? 3 : 0);
    expect(text).toContain("\nUSER node\nCMD ");
  });
});

it("DEC121 the worker gives the memory of an image back at once", () => {
  const text = read("ops/railway/worker.Dockerfile");
  for (const name of ["MALLOC_ARENA_MAX=2", "MALLOC_MMAP_THRESHOLD_=131072"]) {
    expect(text).toMatch(new RegExp(`^ENV .*${name}`, "m"));
  }
});

it("SEC06 .dockerignore keeps the local secrets and the history out", () => {
  const lines = read(".dockerignore").split(/\r?\n/);
  for (const line of ["**/.env", "**/.env.*", ".git", "**/node_modules"]) {
    expect(lines).toContain(line);
  }
  expect(lines.filter((line) => line.startsWith("!"))).toEqual([]);
});
