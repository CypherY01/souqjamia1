// Task 7.3 (DEC112 c, d and h, DEC113): the decisions the dialog offers. The database decides again
// (app.decide_report, app.restrict_account); tests/integration/admin-reports.test.ts covers that.
import { describe, expect, it } from "vitest";
import {
  REPORT_REASONS_BY_TARGET,
  accountActionOptions,
  decisionFitsTarget,
  decisionOptions,
  defaultNoticeReason,
  noticeReasonsFor,
  suspensionExtends,
  contentAction,
  type DecisionContext,
} from "@souq/domain";

const now = new Date("2026-12-24T12:00:00Z");
const days = (n: number) => new Date(now.getTime() + n * 86_400_000);

function context(overrides: Partial<DecisionContext> = {}): DecisionContext {
  return {
    targetType: "listing",
    owner: true,
    account: "active",
    suspendedUntil: null,
    memberDeleted: false,
    hasAvatar: true,
    nameSystem: false,
    now,
    ...overrides,
  };
}

function choices(overrides: Partial<DecisionContext> = {}) {
  return Object.fromEntries(
    decisionOptions(context(overrides)).map((option) => [option.decision, option.blocked]),
  );
}

describe("DEC112 c and d: the decisions offered", () => {
  it("DEC112 c hide_content fits listings, wanted requests and reviews only", () => {
    for (const type of ["listing", "wanted", "review"] as const) {
      expect(decisionFitsTarget(type, "hide_content")).toBe(true);
    }
    for (const type of ["conversation", "message", "user"] as const) {
      expect(decisionFitsTarget(type, "hide_content")).toBe(false);
      expect(Object.keys(choices({ targetType: type }))).not.toContain("hide_content");
    }
  });

  it("TC57 a moderator is never offered a ban; the owner is", () => {
    expect(Object.keys(choices({ owner: false }))).not.toContain("ban");
    expect(Object.keys(choices({ owner: true }))).toContain("ban");
  });

  it("an active account: every decision may be chosen, in the dialog's order", () => {
    expect(choices()).toEqual({
      dismiss: null,
      warn: null,
      hide_content: null,
      suspend_7d: null,
      suspend_30d: null,
      ban: null,
    });
  });
});

describe("DEC113: a suspension of a suspended account only extends it", () => {
  it("DEC113 suspended 7 days: 30 days extends it, 7 days does not (shown, disabled)", () => {
    const result = choices({ account: "suspended", suspendedUntil: days(7) });
    expect(result.suspend_30d).toBeNull();
    expect(result.suspend_7d).toBe("not_extending");
  });

  it("DEC113 suspended 30 days: neither suspension extends it; the owner may still ban", () => {
    const result = choices({ account: "suspended", suspendedUntil: days(30) });
    expect(result.suspend_7d).toBe("not_extending");
    expect(result.suspend_30d).toBe("not_extending");
    expect(result.ban).toBeNull();
    expect(result.warn).toBeNull();
  });

  it("DEC113 a ban follows a suspension for the owner only", () => {
    expect(choices({ account: "suspended", suspendedUntil: days(3) }).ban).toBeNull();
    expect(
      Object.keys(choices({ account: "suspended", suspendedUntil: days(3), owner: false })),
    ).not.toContain("ban");
  });

  it("DEC113 a banned account takes no suspension and no second ban", () => {
    const result = choices({ account: "banned" });
    expect(result.suspend_7d).toBe("banned");
    expect(result.suspend_30d).toBe("banned");
    expect(result.ban).toBe("banned");
    expect(result.warn).toBeNull();
    expect(result.dismiss).toBeNull();
    expect(result.hide_content).toBeNull();
  });

  it("a deleted member: no account decision; dismissing and hiding stay", () => {
    const result = choices({ memberDeleted: true });
    expect(result.warn).toBe("deleted");
    expect(result.ban).toBe("deleted");
    expect(result.dismiss).toBeNull();
    expect(result.hide_content).toBeNull();
  });

  it("DEC113 the end must come strictly after the current one", () => {
    expect(suspensionExtends(days(7), 7, now)).toBe(false);
    expect(suspensionExtends(days(6.9), 7, now)).toBe(true);
    expect(suspensionExtends(days(7), 30, now)).toBe(true);
  });
});

describe("DEC112 h: the reason the member is told", () => {
  it("DEC112 h the list is the target type's reasons, starting with the reporter's when it fits", () => {
    for (const [type, reasons] of Object.entries(REPORT_REASONS_BY_TARGET)) {
      expect(noticeReasonsFor(type as keyof typeof REPORT_REASONS_BY_TARGET)).toEqual(reasons);
    }
    expect(defaultNoticeReason("listing", "fraud")).toBe("fraud");
    const unfit = (["harassment", "illegal_goods", "fraud", "spam"] as const).find(
      (reason) => !REPORT_REASONS_BY_TARGET.review.includes(reason),
    );
    if (unfit !== undefined) expect(defaultNoticeReason("review", unfit)).toBe("other");
  });
});

describe("DEC114 n: the actions offered on an account", () => {
  const offered = (overrides: Partial<Parameters<typeof accountActionOptions>[0]> = {}) =>
    accountActionOptions({
      owner: true,
      account: "active",
      suspendedUntil: null,
      hasAvatar: true,
      nameSystem: false,
      now,
      ...overrides,
    }).map((option) => `${option.choice}${option.blocked === null ? "" : `:${option.blocked}`}`);

  it("DEC114 n an active account: no lifting; a ban for the owner only", () => {
    expect(offered()).toEqual([
      "warning",
      "reset_display_name",
      "remove_avatar",
      "suspend_7d",
      "suspend_30d",
      "ban",
    ]);
    expect(offered({ owner: false })).toEqual([
      "warning",
      "reset_display_name",
      "remove_avatar",
      "suspend_7d",
      "suspend_30d",
    ]);
  });

  it("DEC114 n a suspended account: the lifting first; DEC113 what does not extend is blocked", () => {
    expect(offered({ owner: false, account: "suspended", suspendedUntil: days(20) })).toEqual([
      "unsuspend",
      "warning",
      "reset_display_name",
      "remove_avatar",
      "suspend_7d:not_extending",
      "suspend_30d",
    ]);
  });

  it("DEC114 n a banned account: the lifting first and for the owner only, no other restriction", () => {
    expect(offered({ account: "banned" })).toEqual([
      "unban",
      "warning",
      "reset_display_name",
      "remove_avatar",
      "suspend_7d:banned",
      "suspend_30d:banned",
      "ban:banned",
    ]);
    expect(offered({ owner: false, account: "banned" })).toEqual([
      "warning",
      "reset_display_name",
      "remove_avatar",
      "suspend_7d:banned",
      "suspend_30d:banned",
    ]);
  });
});

describe("DEC115 l and y: the two profile decisions", () => {
  it("DEC115 l a case on a member offers them; no avatar or a name the site gave blocks one", () => {
    expect(choices({ targetType: "user" })).toMatchObject({
      reset_display_name: null,
      remove_avatar: null,
    });
    expect(choices({ targetType: "user", hasAvatar: false, nameSystem: true })).toMatchObject({
      reset_display_name: "system_name",
      remove_avatar: "no_avatar",
    });
    expect(Object.keys(choices({ targetType: "listing" }))).not.toContain("remove_avatar");
  });
});

describe("DEC115 c, d and h: the one action a content allows", () => {
  const free = {
    hidden: false,
    isSelf: false,
    reporterBlocked: false,
    ownerDeleted: false,
    openReports: 0,
  };
  it("hides a visible content and shows a hidden one again", () => {
    expect(contentAction(free)).toEqual({ action: "hide", blocked: null });
    expect(contentAction({ ...free, hidden: true })).toEqual({ action: "unhide", blocked: null });
  });
  it.each([
    [{ isSelf: true }, "self"],
    [{ reporterBlocked: true }, "reporter"],
    [{ openReports: 2 }, "open_reports"],
    [{ hidden: true, ownerDeleted: true }, "owner_deleted"],
  ] as const)("%o is blocked with its reason", (change, blocked) => {
    expect(contentAction({ ...free, ...change }).blocked).toBe(blocked);
  });
});
