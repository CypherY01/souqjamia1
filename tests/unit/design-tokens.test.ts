import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Chapter 02: "test each actual text and background combination for contrast".
// WCAG 2.2 AA: 4.5:1 for text, 3:1 for control boundaries and focus indicators.
const css = readFileSync(join(import.meta.dirname, "../../apps/web/app/tokens.css"), "utf8");
const tokens = new Map(
  [...css.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1] ?? "", m[2] ?? ""]),
);

function color(name: string): string {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`No token --${name}`);
  return value;
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// [text, background] pairs used by the components.
const textPairs: [string, string][] = [
  ["text", "page"],
  ["text", "card"],
  ["text-muted", "page"],
  ["text-muted", "card"],
  ["text-muted", "divider"], // disabled button
  ["primary", "page"], // links
  ["primary", "card"],
  ["primary", "subtle-green"], // condition badge, success alert
  ["on-primary", "primary"],
  ["on-surface-dark", "surface-dark"], // footer
  ["on-accent", "accent"], // the admin menu's count
  ["text", "subtle-gold"],
  ["primary", "subtle-gold"], // task m3: the link in the admin welcome card
  ["text", "subtle-green"],
  ["text-muted", "subtle-green"], // task 4.2: a selected choice card's hint
  ["text", "warning-bg"],
  ["warning-text", "warning-bg"],
  ["danger", "card"], // field errors, danger alert
  ["danger", "page"],
  ["on-danger", "danger"], // danger button, unread count
  // DEC103 (task m2): muted surfaces, chat bubbles, the urgent chip.
  ["text", "surface-muted"],
  ["text-muted", "surface-muted"],
  ["primary", "surface-muted"],
  ["text", "bubble-mine"],
  ["text-muted", "bubble-mine"], // a message's time
  ["primary", "bubble-mine"], // a link in a message
  ["text", "bubble-other"],
  ["text-muted", "bubble-other"],
  ["warning-text", "warning-bg"],
  // DEC103 (item ق8, owner: set A): the condition chips.
  // DEC105 f: the WhatsApp button: dark text on white, and on its hover (surface-muted).
  ["text", "card"],
  ["text", "surface-muted"],
  ...["new", "likenew", "good", "fair", "used"].map((c): [string, string] => [
    `cond-${c}-text`,
    `cond-${c}-bg`,
  ]),
];

// [boundary, background] pairs: control borders and focus rings.
const boundaryPairs: [string, string][] = [
  // Owner review of task wa: the secondary removal button's red border (its text: danger on card
  // and on surface-muted, above).
  ["danger", "card"],
  ["control-border", "card"],
  ["control-border", "page"],
  ["primary", "card"], // focus ring
  ["primary", "page"],
  ["primary", "subtle-green"], // task 4.2: a selected choice card, the current step
  ["on-surface-dark", "surface-dark"], // focus ring in the footer
  ["on-primary", "primary"], // task m3: focus ring in the admin header
  ["primary", "surface-muted"], // focus ring in the chat area
  ["danger", "surface-muted"], // owner review 2 of m2: a chat thumbnail that failed
  ["control-border", "surface-muted"], // a chat thumbnail's frame
  // DEC105 f: the WhatsApp button's frame, white, on the chat head (card or page) and the preview.
  ["control-border", "card"],
  ["control-border", "page"],
  ["control-border", "surface-muted"],
  // Owner review of 7.2 (item 4): the message's quiet ⋮ on the other party's bubble.
  ["icon-soft", "bubble-other"],
  ["icon-soft", "card"],
  // Owner review of 7.4 (item 1): the frame of «موقوف» on a card («محظور»: danger on card, above).
  ["warning-text", "card"],
];

describe("design tokens (chapter 02, WCAG 2.2 AA)", () => {
  it.each(textPairs)("text --color-%s on --color-%s is at least 4.5:1", (fg, bg) => {
    expect(contrast(color(`color-${fg}`), color(`color-${bg}`))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(boundaryPairs)("boundary --color-%s on --color-%s is at least 3:1", (fg, bg) => {
    expect(contrast(color(`color-${fg}`), color(`color-${bg}`))).toBeGreaterThanOrEqual(3);
  });

  it("DEC105 f: the WhatsApp logo is the official green, on a white button, never a text color", () => {
    expect(color("color-whatsapp-logo").toLowerCase()).toBe("#25d366");
    // The logo sits beside the text «تواصل عبر واتساب» (decorative); the text pair is checked above.
    expect(textPairs.some(([fg]) => fg === "whatsapp-logo")).toBe(false);
    expect(contrast(color("color-text"), color("color-card"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color("color-control-border"), color("color-card"))).toBeGreaterThanOrEqual(3);
  });

  it("owner decision on task 1.5, item 4: control borders #6B7280, dividers #E5E7EB", () => {
    expect(color("color-control-border").toLowerCase()).toBe("#6b7280");
    expect(color("color-divider").toLowerCase()).toBe("#e5e7eb");
  });

  it("DEC103 type scale, radii and control sizes", () => {
    const value = (name: string) => css.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1];
    expect(value("text-base")).toBe("0.9375rem");
    expect(value("text-input")).toBe("1rem");
    expect(value("text-xl")).toBe("1.25rem");
    expect([value("radius-control"), value("radius-card"), value("radius-container")]).toEqual([
      "8px",
      "12px",
      "16px",
    ]);
    expect([value("target-size"), value("control-md"), value("control-sm")]).toEqual([
      "44px",
      "40px",
      "32px",
    ]);
  });

  it("gold fails as text on white, so it is only a background", () => {
    expect(contrast(color("color-accent"), color("color-card"))).toBeLessThan(4.5);
  });
});
