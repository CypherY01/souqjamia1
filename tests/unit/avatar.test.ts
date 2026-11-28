// Task 4.7 (chapter 02, DEC88, TC31, TC75): the avatar's fallback initial.
import { describe, expect, it } from "vitest";
import { avatarInitial } from "../../apps/web/lib/profile/initial.ts";

const RLM = String.fromCodePoint(0x200f);
const LRI = String.fromCodePoint(0x2066);

describe("avatarInitial", () => {
  it("TC75 the initial is the first character of an Arabic name, with its marks", () => {
    expect(avatarInitial("محمد")).toBe("م");
    expect(avatarInitial(`أ${String.fromCodePoint(0x064e)}حمد`)).toBe(
      `أ${String.fromCodePoint(0x064e)}`,
    );
  });

  it("a Latin name gives its upper-case letter, after trimming", () => {
    expect(avatarInitial("  sara ")).toBe("S");
  });

  it("an emoji or a character outside the BMP stays whole", () => {
    const flag = String.fromCodePoint(0x1f1f8, 0x1f1e6);
    expect(avatarInitial(`${flag} عضو`)).toBe(flag);
    expect(avatarInitial(String.fromCodePoint(0x20bb7) + "ab")).toBe(String.fromCodePoint(0x20bb7));
  });

  it("TC31 bidi controls before the name are skipped", () => {
    expect(avatarInitial(`${RLM}${LRI}نور`)).toBe("ن");
  });

  it("a name with nothing visible falls back to a question mark", () => {
    expect(avatarInitial(RLM)).toBe(String.fromCodePoint(0x061f));
  });
});
