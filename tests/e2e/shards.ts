// Task 5.7 (item 0a): the two E2E shards of CI, by file and measured time, instead of
// `--shard=N/2`. Playwright splits by test count, and shell.spec.ts alone has 60 quick tests while
// the conversation, offer, meetup and Realtime files have few slow ones: on 4800056 the count split
// gave 1172 s of test time to shard 1 and 771 s to shard 2 (local CI=1 run, plan/task-5.7.md).
// These lists give 954 s and 953 s.
//
// CI sets E2E_SHARD=1 or 2 (.github/workflows/ci.yml); without it every file runs, as locally.
// tests/unit/e2e-shards.test.ts fails when a *.spec.ts file is in neither list, in both, or a
// listed file does not exist: put a new file in the lighter shard (its time from the JSON report,
// tests/test-reports/e2e.json, `duration` of each result).

export const E2E_SHARDS: Record<"1" | "2", readonly string[]> = {
  "1": [
    "account.spec.ts",
    "admin.spec.ts",
    "chat-images.spec.ts",
    "deals.spec.ts",
    "deletion.spec.ts",
    "http.spec.ts",
    "market.spec.ts",
    "messages.spec.ts",
    "my-listings.spec.ts",
    "no-js.spec.ts",
    "offers.spec.ts",
    "profile.spec.ts",
    "recovery.spec.ts",
    "reports.spec.ts",
    "sell.spec.ts",
    "shell.spec.ts",
    "wanted.spec.ts",
  ],
  "2": [
    "account-profile.spec.ts",
    "admin-accounts.spec.ts",
    "admin-content.spec.ts",
    "admin-reports.spec.ts",
    "blocks.spec.ts",
    "conversations.spec.ts",
    "favorites.spec.ts",
    "layout.spec.ts",
    "login.spec.ts",
    "logout.spec.ts",
    "notifications.spec.ts",
    "policies.spec.ts",
    "realtime.spec.ts",
    "restricted.spec.ts",
    "retention.spec.ts",
    "reviews.spec.ts",
    "security.spec.ts",
    "signup-confirm.spec.ts",
    "signup.spec.ts",
    "upload.spec.ts",
    "whatsapp.spec.ts",
  ],
};

/** testMatch for the shard named by E2E_SHARD, or every spec file without it. */
export function shardTestMatch(value: string | undefined): string | string[] {
  if (value === undefined || value === "") return "**/*.spec.ts";
  if (value !== "1" && value !== "2") throw new Error(`E2E_SHARD must be 1 or 2, not ${value}`);
  return E2E_SHARDS[value].map((file) => `**/${file}`);
}
