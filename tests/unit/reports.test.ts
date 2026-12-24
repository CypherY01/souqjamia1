// Task 7.2 (DEC110): the shared report rules (packages/domain/src/reports.ts) and the reporter's
// status badge (the card's text is tested in E2E). FR43, FR45, TC18, DEC110 g, m, n.
import { describe, expect, it } from "vitest";
import {
  REPORT_REASONS_BY_TARGET,
  enums,
  isReportReason,
  isReportTargetType,
  parseReportDetails,
  reportBadge,
  reportReasonAllowed,
} from "@souq/domain";

describe("DEC110 n: the reasons of each target type", () => {
  it("DEC110 n the approved table, in the dialog's order", () => {
    expect(REPORT_REASONS_BY_TARGET).toEqual({
      listing: [
        "inappropriate_content",
        "fraud",
        "illegal_goods",
        "harassment",
        "spam",
        "misleading_price",
        "other",
      ],
      wanted: [
        "inappropriate_content",
        "fraud",
        "illegal_goods",
        "harassment",
        "spam",
        "misleading_price",
        "other",
      ],
      conversation: [
        "inappropriate_content",
        "fraud",
        "illegal_goods",
        "harassment",
        "spam",
        "other",
      ],
      message: ["inappropriate_content", "fraud", "illegal_goods", "harassment", "spam", "other"],
      review: ["inappropriate_content", "fraud", "harassment", "other"],
      user: ["inappropriate_content", "fraud", "harassment", "spam", "other"],
    });
  });

  it("DEC110 n every type has every stored type and only stored reasons", () => {
    expect(Object.keys(REPORT_REASONS_BY_TARGET).sort()).toEqual(
      [...enums.ReportTargetType].sort(),
    );
    for (const reasons of Object.values(REPORT_REASONS_BY_TARGET)) {
      for (const reason of reasons) expect(enums.ReportReason).toContain(reason);
      expect(reasons.at(-1)).toBe("other");
    }
    expect(reportReasonAllowed("review", "spam")).toBe(false);
    expect(reportReasonAllowed("user", "misleading_price")).toBe(false);
    expect(reportReasonAllowed("message", "illegal_goods")).toBe(true);
  });

  it("DEC110 n the guards accept stored values only", () => {
    expect(isReportTargetType("listing")).toBe(true);
    expect(isReportTargetType("page")).toBe(false);
    expect(isReportReason("fraud")).toBe(true);
    expect(isReportReason("rude")).toBe(false);
  });
});

describe("TC18: the details", () => {
  it("TC18 details are optional unless the reason is «سبب آخر»", () => {
    expect(parseReportDetails(undefined, "fraud")).toEqual({ ok: true, value: null });
    expect(parseReportDetails("   ", "fraud")).toEqual({ ok: true, value: null });
    expect(parseReportDetails(null, "other")).toEqual({ ok: false, error: "required" });
    expect(parseReportDetails("قصير جداً", "other")).toEqual({ ok: false, error: "too_small" });
    expect(parseReportDetails("  عشرة أحرف هنا  ", "other")).toEqual({
      ok: true,
      value: "عشرة أحرف هنا",
    });
  });

  it("TC18 the limit is 2000 code points after NFC and trim", () => {
    expect(parseReportDetails("😀".repeat(2000), "fraud")).toMatchObject({ ok: true });
    expect(parseReportDetails("أ".repeat(2001), "fraud")).toEqual({ ok: false, error: "too_big" });
    expect(parseReportDetails("e\u0301", "fraud")).toEqual({ ok: true, value: "\u00e9" });
  });
});

describe("DEC110 g: the status in the reporter's words", () => {
  it("DEC110 g a closed report shows its outcome", () => {
    expect(reportBadge("received", null)).toBe("received");
    expect(reportBadge("in_review", null)).toBe("in_review");
    expect(reportBadge("closed", "action_taken")).toBe("action_taken");
    expect(reportBadge("closed", "no_violation")).toBe("no_violation");
    expect(reportBadge("closed", null)).toBe("closed");
  });
});
