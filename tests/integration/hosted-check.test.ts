// Task 8.3 (DEC68, DEC121): pnpm hosted:check against the local stack. What a hosted project must
// not have (fixtures, .test accounts) is what the local one has, so both answers are seen.
import { afterAll, expect, it } from "vitest";
import {
  databaseChecks,
  joinReason,
  runChecks,
  supabaseChecks,
  type Check,
} from "../../scripts/hosted-check.ts";
import { readLocalStack } from "../../scripts/local-supabase.ts";
import { closeDb, dbPool, rolledBack } from "./_harness/db.ts";

afterAll(closeDb);

async function results(checks: readonly Check[]): Promise<Map<string, boolean>> {
  const lines: string[] = [];
  await runChecks(checks, (line) => lines.push(line));
  return new Map(checks.map((check, i) => [check.name, lines[i]?.startsWith("نجح") ?? false]));
}

it("DEC68 the database checks pass on our migrations, and see the local fixtures", async () => {
  await rolledBack(async (client) => {
    const found = await results(databaseChecks(client));
    const wrong = [...found].filter(([, right]) => !right).map(([name]) => name);
    // The draft policy version, the test colleges and the test accounts are local only. The audit
    // log of Supabase Auth is on locally.
    expect(wrong.filter((name) => !/بيانات تجريبية|التصنيفات|سجل الدخول/.test(name))).toEqual([]);
    expect(wrong.some((name) => name.includes("بيانات تجريبية"))).toBe(true);
  });
});

it("DEC68 a table without RLS and a missing migration are found", async () => {
  await rolledBack(async (client) => {
    await client.query("create table public.hosted_check_probe (id int)");
    await client.query(
      "delete from supabase_migrations.schema_migrations where version = '20261229090000'",
    );
    const found = await results(databaseChecks(client));
    expect(found.get("الهجرات كلها مطبَّقة")).toBe(false);
    expect([...found].find(([name]) => name.startsWith("الفحص الأمني"))?.[1]).toBe(false);
  });
});

it("DEC92 public channels are refused, and a right signature is told from a wrong one", async () => {
  const stack = readLocalStack();
  const target = { url: stack.apiUrl, publishableKey: stack.publishableKey };
  // Realtime reads its tenant row again within about 15 seconds of the start.
  await expect
    .poll(() => joinReason(target, "public-hosted-check", false), {
      timeout: 25_000,
      interval: 1000,
    })
    .toContain("PrivateOnly");
  const name = (checks: Map<string, boolean>) =>
    [...checks].filter(([, right]) => right).map(([key]) => key.slice(0, 20));
  const realtime = (jwtSecret: string) => supabaseChecks({ ...target, jwtSecret }).slice(2);
  expect(name(await results(realtime(stack.jwtSecret)))).toHaveLength(2);
  expect(name(await results(realtime(`${stack.jwtSecret}x`)))).toHaveLength(1);
}, 60_000);

it("DEC121 the local stack has no TLS, so nothing here connects to it as a hosted one", async () => {
  const { rows } = await dbPool().query<{ ssl: string }>("show ssl");
  expect(rows[0]?.ssl).toBe("off");
});
