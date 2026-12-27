// Task m3 (DEC117 c, h, i and l): the rules of the panel that need no database.
import { describe, expect, it } from "vitest";
import { moderatorBlock, STAFF_PERMISSIONS } from "@souq/domain";
import { t } from "@souq/i18n";
import { withExample } from "../../apps/web/components/admin/examples.ts";
import { welcomeClosedCookie } from "../../apps/web/lib/admin/welcome.ts";

describe("DEC117 h: a ready example in the reason field", () => {
  const examples = ["أول", "ثانٍ"];
  it("fills an empty field and takes the place of another example", () => {
    expect(withExample("  ", "أول", examples)).toBe("أول");
    expect(withExample("أول", "ثانٍ", examples)).toBe("ثانٍ");
  });
  it("never replaces what the staff typed", () => {
    expect(withExample("كتبت سبباً", "أول", examples)).toBe("كتبت سبباً\nأول");
  });
});

describe("DEC117 i: who cannot be made a moderator", () => {
  const member = { roles: [] as string[], accountStatus: "active", deletionRequested: false };
  it.each([
    [{}, null],
    [{ roles: ["moderator"] }, "moderator"],
    [{ roles: ["owner"] }, "owner"],
    [{ accountStatus: "suspended" }, "suspended"],
    [{ accountStatus: "banned" }, "banned"],
    [{ deletionRequested: true }, "deletion"],
  ])("%o: %s", (change, expected) => {
    expect(moderatorBlock({ ...member, ...change })).toBe(expected);
  });
});

describe("DEC117 l: the permissions", () => {
  it("each line has its words, and a moderator has nothing the owner lacks", () => {
    for (const item of STAFF_PERMISSIONS) {
      expect(t(`admin.permissions.item.${item.key}`)).not.toBe("");
      expect(item.moderator && !item.owner).toBe(false);
    }
  });
});

describe("DEC117 c: the welcome card's cookie", () => {
  it("is for the panel only, lasts a year and is Secure over https", () => {
    expect(welcomeClosedCookie(false)).toBe(
      "souq-admin-welcome=closed; Path=/admin; Max-Age=31536000; SameSite=Lax",
    );
    expect(welcomeClosedCookie(true)).toMatch(/; Secure$/);
  });
});
