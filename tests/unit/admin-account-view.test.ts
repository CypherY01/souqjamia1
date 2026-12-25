// Owner review of 7.4 (items 3 and 5): the text of a report's link in a member's page, and the
// size of the Turnstile widget in a narrow dialog.
import { describe, expect, it } from "vitest";
import { accountReportText } from "../../apps/web/components/admin/reports/labels.ts";
import { turnstileSize } from "../../apps/web/lib/client/turnstile-size.ts";

describe("DEC114 z a report's link in a member's page", () => {
  it("a report on the member: the reason alone, never their name again", () => {
    expect(accountReportText("user", "عضو تجريبي", "harassment")).toBe("إساءة أو مضايقة");
  });
  it("a listing or a request: the kind, the title and the reason", () => {
    expect(accountReportText("listing", "كتاب تجريبي", "fraud")).toBe(
      "إعلان: كتاب تجريبي · احتيال أو نصب",
    );
    expect(accountReportText("wanted", "طاولة تجريبية", "spam")).toBe(
      "طلب شراء: طاولة تجريبية · مكرر أو مزعج",
    );
    expect(accountReportText("listing", null, "spam")).toBe("إعلان · مكرر أو مزعج");
  });
  it.each([
    ["message", "رسالة · إساءة أو مضايقة"],
    ["conversation", "محادثة · إساءة أو مضايقة"],
    ["review", "تقييم · إساءة أو مضايقة"],
  ] as const)("a %s: the kind and the reason, without the member's name", (type, text) => {
    expect(accountReportText(type, "عضو تجريبي", "harassment")).toBe(text);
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
