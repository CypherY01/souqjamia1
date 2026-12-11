import { describe, expect, it } from "vitest";
import {
  countChars,
  normalizeDigits,
  parseAmount,
  stripBidiControls,
  wholeRiyalsError,
} from "@souq/domain";

describe("DEC50 digits", () => {
  it("converts Arabic-Indic and extended Arabic-Indic digits to Western ones", () => {
    expect(normalizeDigits("٣٥٠")).toBe("350");
    expect(normalizeDigits("۳۵۰")).toBe("350");
    expect(normalizeDigits("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
    expect(normalizeDigits("سعر ٣٥ و 40")).toBe("سعر 35 و 40");
  });
});

describe("DEC98 parseAmount: whole riyals to integer halalas, never rounded", () => {
  it.each([
    ["350", 35000],
    ["٣٥٠", 35000],
    ["۳۵۰", 35000],
    [" 0 ", 0],
    ["1", 100],
    ["007", 700],
    ["50000", 5000000],
  ])("accepts %s as %i halalas", (input, halalas) => {
    expect(parseAmount(input)).toEqual({ ok: true, halalas });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["350.5", "too_many_decimals"],
    ["350.50", "too_many_decimals"],
    ["350.00", "too_many_decimals"],
    ["0.99", "too_many_decimals"],
    ["50000.5", "too_many_decimals"],
    ["٣٥٠٫٥٠", "too_many_decimals"],
    [".5", "too_many_decimals"],
    ["5.", "too_many_decimals"],
    ["1,200", "invalid"],
    ["١٬٢٠٠", "invalid"],
    ["1,200.01", "invalid"],
    ["-5", "invalid"],
    ["+5", "invalid"],
    ["5e3", "invalid"],
    ["350 ريال", "invalid"],
    ["35،0", "invalid"],
    [".", "invalid"],
    ["1234567890", "too_large"],
  ])("rejects %j as %s", (input, error) => {
    expect(parseAmount(input)).toEqual({ ok: false, error });
  });

  it("DEC98 wholeRiyalsError: a multiple of 100 halalas or too_many_decimals", () => {
    expect(wholeRiyalsError(0)).toBeNull();
    expect(wholeRiyalsError(35000)).toBeNull();
    expect(wholeRiyalsError(35050)).toBe("too_many_decimals");
    expect(wholeRiyalsError(99)).toBe("too_many_decimals");
  });
});

describe("text rules", () => {
  it("counts code points after NFC and trimming", () => {
    expect(countChars("  سوق  ")).toBe(3);
    expect(countChars("e\u0301")).toBe(1); // NFC composes e + accent into one code point
    expect(countChars("👍")).toBe(1);
  });

  it("TC31: removes bidi embedding, override and isolate controls, keeps marks", () => {
    expect(stripBidiControls("a\u202eb\u202cc\u2066d\u2069")).toBe("abcd");
    expect(stripBidiControls("a\u200fb\u200ec")).toBe("a\u200fb\u200ec");
  });
});
