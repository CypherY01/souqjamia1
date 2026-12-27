// Owner review of 7.4 (items 3 and 5): the text of a report's link in a member's page, and the
// size of the Turnstile widget in a narrow dialog.
import { describe, expect, it } from "vitest";
import { accountReportText } from "../../apps/web/components/admin/reports/labels.ts";
import { turnstileSize } from "../../apps/web/lib/client/turnstile-size.ts";

describe("DEC114 z, DEC117 a report in a member's page", () => {
  it("a report on the member: the reason alone, never their name again", () => {
    expect(accountReportText("user", "عضو تجريبي", "harassment")).toEqual({
      title: "إساءة أو مضايقة",
      reason: null,
    });
  });
  it.each([
    ["listing", "كتاب تجريبي", "إعلان: كتاب تجريبي"],
    ["wanted", "طاولة تجريبية", "طلب شراء: طاولة تجريبية"],
    ["message", "عضو تجريبي", "رسالة من عضو تجريبي"],
    ["listing", null, "إعلان (لا وصف)"],
  ] as const)("a %s: what was reported, and the reason under it", (type, label, title) => {
    expect(accountReportText(type, label, "spam")).toEqual({ title, reason: "مكرر أو مزعج" });
  });
});

describe("Turnstile's size (flexible needs 300 px)", () => {
  it.each([
    [true, 294, "compact"],
    [true, 300, "flexible"],
    [true, 470, "flexible"],
    [false, 280, "flexible"],
  ] as const)("in a dialog: %s, room %i px: %s", (inDialog, room, size) => {
    expect(turnstileSize(inDialog, room)).toBe(size);
  });
});
