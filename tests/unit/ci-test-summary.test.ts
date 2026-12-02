// Task 5.6 (item 0): the job summary of failed tests (scripts/ci-test-summary.ts). Fake keys are
// built at run time (never a secret-like string in the source, SEC06).
import { describe, expect, it } from "vitest";
import {
  firstLine,
  markdown,
  playwrightSummary,
  vitestSummary,
} from "../../scripts/ci-test-summary.ts";

const fakeJwt = ["eyJ", "hbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiJ4In0", ".", "c2lnbmF0dXJl"].join("");
const fakeKey = ["sb", "secret", "abcDEF123"].join("_");

describe("firstLine", () => {
  it("keeps the first non-empty line, without colors, and masks tokens and keys", () => {
    expect(firstLine("\n\u001b[31mError: expected true\u001b[39m\n  at x")).toBe(
      "Error: expected true",
    );
    expect(firstLine(`token ${fakeJwt} and ${fakeKey}`)).toBe(
      "token [masked-jwt] and [masked-key]",
    );
    expect(firstLine("a | b")).toBe("a \\| b");
    expect(firstLine(undefined)).toBe("");
  });
});

describe("playwrightSummary", () => {
  const report = {
    suites: [
      {
        title: "realtime.spec.ts",
        file: "realtime.spec.ts",
        specs: [
          {
            title: "FR49 TC56 logout closes the Realtime connection",
            file: "realtime.spec.ts",
            line: 231,
            tests: [
              {
                projectName: "mobile-360",
                status: "unexpected",
                results: [
                  {
                    status: "failed",
                    error: { message: "Error: expect(received).toBe(expected)\nmore" },
                  },
                ],
              },
              { projectName: "tablet-768", status: "skipped", results: [] },
            ],
          },
        ],
        suites: [
          {
            title: "group",
            specs: [
              {
                title: "passes",
                file: "realtime.spec.ts",
                line: 300,
                tests: [{ projectName: "mobile-360", status: "expected", results: [] }],
              },
            ],
          },
        ],
      },
    ],
  };

  it("lists each failed test with its file, line, project and error line", () => {
    const summary = playwrightSummary(report);
    expect(summary.total).toBe(3);
    expect(summary.failed).toEqual([
      {
        file: "realtime.spec.ts:231",
        project: "mobile-360",
        title: "FR49 TC56 logout closes the Realtime connection",
        error: "Error: expect(received).toBe(expected)",
      },
    ]);
    expect(summary.flaky).toEqual([]);
    const text = markdown("E2E (1/2)", summary);
    expect(text).toContain("3 tests, 1 failed. No retries");
    expect(text).toContain("| `realtime.spec.ts:231` | mobile-360 | FR49 TC56 logout closes");
  });
});

describe("vitestSummary", () => {
  it("lists failed assertions and files that failed to run", () => {
    const summary = vitestSummary(
      {
        testResults: [
          {
            name: "/repo/tests/integration/offers.test.ts",
            status: "failed",
            assertionResults: [
              {
                fullName: "TC43 two pending offers",
                status: "failed",
                failureMessages: ["AssertionError: 409\nstack"],
              },
              { fullName: "TC14", status: "passed" },
            ],
          },
          {
            name: "/repo/tests/integration/broken.test.ts",
            status: "failed",
            message: "SyntaxError: x",
            assertionResults: [],
          },
        ],
      },
      "/repo",
    );
    expect(summary.total).toBe(2);
    expect(summary.failed).toEqual([
      {
        file: "tests/integration/offers.test.ts",
        project: "",
        title: "TC43 two pending offers",
        error: "AssertionError: 409",
      },
      {
        file: "tests/integration/broken.test.ts",
        project: "",
        title: "(the file)",
        error: "SyntaxError: x",
      },
    ]);
  });

  it("says plainly when nothing failed", () => {
    expect(markdown("Integration", { total: 5, failed: [], flaky: [] })).toContain(
      "No failed test.",
    );
  });
});
