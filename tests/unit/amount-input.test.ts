// DEC98 (task m1 item c): the amount field blocks every character that is not a digit.
import { describe, expect, it } from "vitest";
import { isDigitsOnly } from "../../apps/web/components/ui/AmountInput.tsx";

describe("DEC98 AmountInput accepts digits only", () => {
  it("accepts Western, Arabic-Indic and Persian digits, and empty text", () => {
    for (const text of ["", "350", "٣٥٠", "۳۵۰"]) {
      expect(isDigitsOnly(text)).toBe(true);
    }
  });

  it("refuses a dot, a comma, the Arabic decimal and thousands separators, and letters", () => {
    for (const text of [".", ",", "٫", "٬", "،", "350.5", "1,000", "-1", "e", " "]) {
      expect(isDigitsOnly(text)).toBe(false);
    }
  });
});
