// Task 7.1 (DEC29, DEC109): the role rules shared by the browser and the server.
import { describe, expect, it } from "vitest";
import {
  ADMIN_REASON_MAX,
  canManageRoles,
  GRANTABLE_ROLES,
  isStaff,
  memberIdFrom,
  parseAdminReason,
} from "@souq/domain";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("DEC109: role rules", () => {
  it("AdminReason: NFC and trimmed, 1 to 2000 code points", () => {
    expect(parseAdminReason("  سبب  ")).toEqual({ ok: true, value: "سبب" });
    expect(parseAdminReason("   ")).toEqual({ ok: false, error: "required" });
    expect(parseAdminReason(null)).toEqual({ ok: false, error: "required" });
    expect(parseAdminReason("س".repeat(ADMIN_REASON_MAX)).ok).toBe(true);
    expect(parseAdminReason("س".repeat(ADMIN_REASON_MAX + 1))).toEqual({
      ok: false,
      error: "too_long",
    });
    // An emoji is one code point, two UTF-16 units.
    expect(parseAdminReason("😀".repeat(ADMIN_REASON_MAX)).ok).toBe(true);
  });

  it("DEC29 only the owner manages roles; any role opens the panel", () => {
    expect(canManageRoles(["owner"])).toBe(true);
    expect(canManageRoles(["moderator"])).toBe(false);
    expect(canManageRoles([])).toBe(false);
    expect(isStaff(["moderator"])).toBe(true);
    expect(isStaff([])).toBe(false);
  });

  it("DEC109 e the moderator role is the only one granted through the API", () => {
    expect(GRANTABLE_ROLES).toEqual(["moderator"]);
  });

  it("a member id comes from a profile link or the bare id", () => {
    expect(memberIdFrom(ID)).toBe(ID);
    expect(memberIdFrom(`http://localhost:3000/profile/${ID}`)).toBe(ID);
    expect(memberIdFrom(`https://souqjamia1.com/profile/${ID.toUpperCase()}/?tab=reviews`)).toBe(
      ID,
    );
    expect(memberIdFrom(`  /profile/${ID}#top  `)).toBe(ID);
    expect(memberIdFrom("https://souqjamia1.com/profile/abc")).toBeNull();
    expect(memberIdFrom("")).toBeNull();
  });
});
