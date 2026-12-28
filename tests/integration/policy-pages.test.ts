// Task 7.8 (DEC118 c, DEC36): the text the site shows is the version members acknowledge.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { afterAll, describe, expect, it } from "vitest";
import { policyTexts } from "@souq/i18n";
import { closeDb, rolledBack } from "./_harness/db.ts";

afterAll(closeDb);

describe("DEC118 the published version and the published text", () => {
  it.each(["terms", "privacy"] as const)("%s: same version, date and page", async (name) => {
    const row = await rolledBack(async (client) => {
      const result = await client.query<{ version: string; effective_at: Date; path: string }>(
        "select version, effective_at, path from app.current_policies() where policy_type = $1",
        [name],
      );
      return result.rows[0];
    });
    expect(row?.version).toBe(policyTexts[name].version);
    expect(row?.effective_at.getTime()).toBe(new Date(policyTexts[name].effectiveAt).getTime());
    expect(row?.path).toBe(`/${name}`);
  });
});
