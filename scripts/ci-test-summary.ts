// CI only (task 5.6, item 0): the failed tests of a run, in the job's summary page
// ($GITHUB_STEP_SUMMARY), so a failure is readable without the raw log (it answers 500 or 403
// for this repository). Reads the JSON report of Playwright (tests/test-reports/e2e.json) or
// Vitest (tests/test-reports/vitest.json) and writes one table: file, project, test and the
// first line of its error, with anything that looks like a token or a key masked. There are no
// retries (retries: 0), so it says so: nothing is hidden as "flaky".
//
// Usage: node scripts/ci-test-summary.ts <e2e|vitest> <report.json> [title]
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { relative } from "node:path";

export interface FailedTest {
  file: string;
  project: string;
  title: string;
  error: string;
}

export interface Summary {
  total: number;
  failed: FailedTest[];
  flaky: FailedTest[];
}

// Terminal colors (ESC [ ... m), built from the code point: no control character in a regex.
const ANSI = new RegExp(`${String.fromCodePoint(27)}\\[[0-9;]*m`, "g");

/** The first non-empty line of an error, without colors, secrets-looking strings or newlines. */
export function firstLine(message: string | undefined): string {
  const line =
    (message ?? "")
      .replace(ANSI, "")
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part !== "") ?? "";
  return line
    .replace(/eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+){0,2}/g, "[masked-jwt]")
    .replace(/sb_(secret|publishable)_[A-Za-z0-9_-]+/g, "[masked-key]")
    .replace(/\|/g, "\\|")
    .slice(0, 240);
}

interface PlaywrightResult {
  status?: string;
  error?: { message?: string };
  errors?: { message?: string }[];
}

interface PlaywrightTest {
  projectName?: string;
  status?: string;
  results?: PlaywrightResult[];
}

interface PlaywrightSpec {
  title?: string;
  file?: string;
  line?: number;
  tests?: PlaywrightTest[];
}

interface PlaywrightSuite {
  title?: string;
  file?: string;
  specs?: PlaywrightSpec[];
  suites?: PlaywrightSuite[];
}

/** Playwright's JSON reporter: "unexpected" is a failure, "flaky" passed on a retry. */
export function playwrightSummary(report: { suites?: PlaywrightSuite[] }): Summary {
  const summary: Summary = { total: 0, failed: [], flaky: [] };
  const visit = (suite: PlaywrightSuite, titles: string[]) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        summary.total += 1;
        if (test.status !== "unexpected" && test.status !== "flaky") continue;
        const last = test.results?.at(-1);
        const entry: FailedTest = {
          file: `${spec.file ?? suite.file ?? "?"}:${String(spec.line ?? 0)}`,
          project: test.projectName ?? "",
          title: [...titles, spec.title ?? ""].filter(Boolean).join(" › "),
          error: firstLine(last?.error?.message ?? last?.errors?.[0]?.message),
        };
        (test.status === "flaky" ? summary.flaky : summary.failed).push(entry);
      }
    }
    for (const child of suite.suites ?? []) visit(child, [...titles, child.title ?? ""]);
  };
  for (const suite of report.suites ?? []) visit(suite, []);
  return summary;
}

interface VitestAssertion {
  fullName?: string;
  title?: string;
  status?: string;
  failureMessages?: string[];
}

interface VitestFile {
  name?: string;
  message?: string;
  status?: string;
  assertionResults?: VitestAssertion[];
}

/** Vitest's JSON reporter (the Jest format): failed assertions, and files that failed to run. */
export function vitestSummary(
  report: { testResults?: VitestFile[] },
  root = process.cwd(),
): Summary {
  const summary: Summary = { total: 0, failed: [], flaky: [] };
  for (const file of report.testResults ?? []) {
    const name = relative(root, file.name ?? "?").replaceAll("\\", "/");
    const assertions = file.assertionResults ?? [];
    summary.total += assertions.length;
    for (const assertion of assertions) {
      if (assertion.status !== "failed") continue;
      summary.failed.push({
        file: name,
        project: "",
        title: assertion.fullName ?? assertion.title ?? "",
        error: firstLine(assertion.failureMessages?.[0]),
      });
    }
    if (file.status === "failed" && assertions.every((a) => a.status !== "failed")) {
      summary.failed.push({
        file: name,
        project: "",
        title: "(the file)",
        error: firstLine(file.message),
      });
    }
  }
  return summary;
}

/** The Markdown block for the job summary. */
export function markdown(title: string, summary: Summary): string {
  const lines = [`### ${title}`, ""];
  lines.push(
    `${String(summary.total)} tests, ${String(summary.failed.length)} failed. No retries (retries: 0): a failure is never hidden as flaky.`,
    "",
  );
  if (summary.failed.length === 0 && summary.flaky.length === 0) {
    lines.push("No failed test.", "");
    return lines.join("\n");
  }
  const table = (rows: FailedTest[], heading: string) => {
    lines.push(
      `**${heading}**`,
      "",
      "| File | Project | Test | First line of the error |",
      "| --- | --- | --- | --- |",
    );
    for (const row of rows) {
      lines.push(
        `| \`${row.file}\` | ${row.project} | ${row.title.replace(/\|/g, "\\|")} | ${row.error} |`,
      );
    }
    lines.push("");
  };
  if (summary.failed.length > 0) table(summary.failed, "Failed");
  if (summary.flaky.length > 0) table(summary.flaky, "Passed only on a retry");
  return lines.join("\n");
}

function main(): void {
  const [kind, file, title] = process.argv.slice(2);
  if ((kind !== "e2e" && kind !== "vitest") || file === undefined) {
    throw new Error("usage: node scripts/ci-test-summary.ts <e2e|vitest> <report.json> [title]");
  }
  const heading = title ?? (kind === "e2e" ? "E2E tests" : "Vitest tests");
  const out = process.env.GITHUB_STEP_SUMMARY;
  const write = (text: string) => {
    if (out === undefined || out === "") process.stdout.write(`${text}\n`);
    else appendFileSync(out, `${text}\n`);
  };
  if (!existsSync(file)) {
    write(
      `### ${heading}\n\nNo report at \`${file}\`: the tests did not run to the end (see the step that failed before them).\n`,
    );
    return;
  }
  const report = JSON.parse(readFileSync(file, "utf8")) as object;
  const summary = kind === "e2e" ? playwrightSummary(report) : vitestSummary(report, process.cwd());
  write(markdown(heading, summary));
}

if (import.meta.main) {
  main();
}
