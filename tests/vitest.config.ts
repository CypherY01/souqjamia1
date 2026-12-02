import { defineConfig } from "vitest/config";

// Unit tests need nothing running. Integration tests need the local Supabase stack
// (`pnpm db:start` and applied migrations); both run in CI from task 2.1.
// Task 5.6 (item 0): in GitHub Actions, an annotation per failed test (github-actions, which
// Vitest also adds by itself there) and a JSON report for the job summary
// (scripts/ci-test-summary.ts) and the artifact uploaded on failure. Locally unchanged.
const GITHUB = process.env.GITHUB_ACTIONS === "true";

export default defineConfig({
  test: {
    ...(GITHUB
      ? {
          reporters: ["default", "github-actions", "json"],
          outputFile: { json: "test-reports/vitest.json" },
        }
      : {}),
    projects: [
      { test: { name: "unit", include: ["unit/**/*.test.ts"] } },
      {
        test: {
          name: "integration",
          include: ["integration/**/*.test.ts"],
          // Checks the stack and migrations, installs the test clock (task 2.1).
          globalSetup: ["integration/_harness/global-setup.ts"],
          testTimeout: 30_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
