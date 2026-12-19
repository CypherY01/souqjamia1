// DEC105 (plan/task-wa.md): the WhatsApp number rules shared by the browser and the server.
import { describe, expect, it } from "vitest";
import {
  nationalNumberOf,
  parseWhatsAppNumber,
  WHATSAPP_COMMON_COUNTRIES,
  WHATSAPP_TITLE_MAX,
  whatsAppCountries,
  whatsAppTitle,
  whatsAppUrl,
} from "@souq/domain";

const names = new Intl.DisplayNames("ar", { type: "region" });

describe("DEC105 d: the number for its country, kept in E.164", () => {
  it("DEC105 a Saudi mobile numbers, with or without the leading zero", () => {
    expect(parseWhatsAppNumber("SA", "0551234567")).toEqual({
      ok: true,
      country: "SA",
      e164: "+966551234567",
    });
    expect(parseWhatsAppNumber("SA", "55 123 4567")).toMatchObject({ e164: "+966551234567" });
    expect(parseWhatsAppNumber("SA", "055-123-4567")).toMatchObject({ e164: "+966551234567" });
  });

  it("DEC105 d Arabic-Indic digits are converted (DEC50)", () => {
    expect(parseWhatsAppNumber("SA", "٠٥٥١٢٣٤٥٦٧")).toMatchObject({ e164: "+966551234567" });
  });

  it("DEC105 d another country, and a number typed with its own code keeps that country", () => {
    expect(parseWhatsAppNumber("EG", "01012345678")).toMatchObject({
      country: "EG",
      e164: "+201012345678",
    });
    expect(parseWhatsAppNumber("SA", "+201012345678")).toMatchObject({ country: "EG" });
    expect(parseWhatsAppNumber("SA", "00201012345678")).toMatchObject({ country: "EG" });
  });

  it("DEC105 d refuses a landline, a short or long number, letters and an unknown country", () => {
    expect(parseWhatsAppNumber("SA", "0112345678")).toEqual({ ok: false, error: "invalid" });
    expect(parseWhatsAppNumber("SA", "0551")).toEqual({ ok: false, error: "invalid" });
    expect(parseWhatsAppNumber("SA", "05512345678901234")).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(parseWhatsAppNumber("SA", "05512a4567")).toEqual({ ok: false, error: "invalid" });
    expect(parseWhatsAppNumber("SA", "   ")).toEqual({ ok: false, error: "required" });
    expect(parseWhatsAppNumber("XX", "0551234567")).toEqual({ ok: false, error: "country" });
    expect(parseWhatsAppNumber("SA", null)).toEqual({ ok: false, error: "required" });
  });

  it("owner review of task wa item 5: the saved number comes back as it is typed in its country", () => {
    expect(nationalNumberOf("+966551234567")).toBe("0551234567");
    expect(nationalNumberOf("+201012345678")).toBe("01012345678");
    expect(nationalNumberOf("+12015550123")).toBe("2015550123");
    // And reads back to the same number.
    for (const [country, e164] of [
      ["SA", "+966551234567"],
      ["EG", "+201012345678"],
      ["US", "+12015550123"],
      ["AE", "+971501234567"],
    ] as const) {
      expect(parseWhatsAppNumber(country, nationalNumberOf(e164))).toMatchObject({ e164 });
    }
  });
});

describe("DEC105 d: the country list", () => {
  it("DEC105 d «الأكثر استخداماً» first in the owner's order, then every other by Arabic name", () => {
    const list = whatsAppCountries((code) => names.of(code));
    expect(list.common.map((c) => c.code)).toEqual([...WHATSAPP_COMMON_COUNTRIES]);
    expect(list.common[0]).toMatchObject({ code: "SA", callingCode: "966" });
    const others = list.others.map((c) => c.name);
    expect(others).toEqual([...others].sort(new Intl.Collator("ar").compare));
    expect(list.others.some((c) => c.code === "SA")).toBe(false);
    expect(list.common.length + list.others.length).toBeGreaterThan(200);
  });
});

describe("DEC105 g: the first message", () => {
  it("DEC105 g a short title stays whole; a long one is cut to the limit with «…»", () => {
    expect(whatsAppTitle("  دراجة   هوائية ")).toBe("دراجة هوائية");
    const long = "كتاب ".repeat(30);
    const cut = whatsAppTitle(long);
    expect(Array.from(cut).length).toBeLessThanOrEqual(WHATSAPP_TITLE_MAX);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("DEC105 g never cuts half a surrogate pair, and drops control and bidi characters", () => {
    const cut = whatsAppTitle("\u{1F600}".repeat(100));
    expect(cut).toBe(`${"\u{1F600}".repeat(WHATSAPP_TITLE_MAX - 1)}…`);
    const rlo = String.fromCharCode(0x202e);
    const bell = String.fromCharCode(7);
    expect(whatsAppTitle(`أ${rlo}ب\nج${bell}د`)).toBe("أ ب ج د");
  });

  it("DEC105 e the wa.me link has digits only and the message encoded", () => {
    expect(whatsAppUrl("+966551234567", "مرحباً «كتاب» & ?")).toBe(
      `https://wa.me/966551234567?text=${encodeURIComponent("مرحباً «كتاب» & ?")}`,
    );
    expect(() => whatsAppUrl("0551234567", "x")).toThrow();
  });
});
