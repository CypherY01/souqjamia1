// Task 7.5 (DEC115 n): the reserved names. The same samples through the domain
// (isReservedDisplayName) and the database (app.display_name_reserved); signup and API016 with
// the real server code. Needs `pnpm db:start` and applied migrations.
import { afterAll, describe, expect, it } from "vitest";
import { isReservedDisplayName, RESERVED_DISPLAY_NAMES } from "@souq/domain";
import { signup } from "../../apps/web/lib/auth/signup.ts";
import {
  flowContext,
  flowEnv,
  guestId,
  jsonRequest,
  outcome,
  signupBody,
} from "./_harness/auth-flow.ts";
import { closeDb, dbPool, scalar } from "./_harness/db.ts";
import { patchProfile } from "./_harness/profile.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { authSignup, signUpMember, testEmail } from "./_harness/users.ts";
import { webDb } from "./_harness/web.ts";

const db = webDb();

afterAll(async () => {
  await db.end();
  await closeDb();
});

const REFUSED = [
  ...RESERVED_DISPLAY_NAMES,
  "أحمد سوق الجامعة",
  "سوق  الجامعه",
  "مُشرف الموقع",
  "ا.ل.م.د.ي.ر",
  "ADMIN",
  "Souq Al-Jamia",
  "عضو سابق",
  "عضو 1234",
  "عضو ١٢٣٤",
];
const ALLOWED = [
  "تسوق الجامعة",
  "مشرف",
  "مشرف العتيبي",
  "عضو 12345",
  "عضو تجريبي",
  "admin1",
  "سارة",
  "مديرة أعمال",
];

describe("DEC115 n: one rule in the domain and in the database", () => {
  it.each([
    [true, REFUSED],
    [false, ALLOWED],
  ] as const)("DEC115 n reserved %s: every sample in both", async (reserved, names) => {
    const result = await dbPool().query<{ name: string; reserved: boolean }>(
      "select n as name, app.display_name_reserved(n) as reserved from unnest($1::text[]) n",
      [names],
    );
    expect(result.rows.filter((row) => row.reserved !== reserved)).toEqual([]);
    expect(names.filter((name) => isReservedDisplayName(name) !== reserved)).toEqual([]);
  });
});

describe("DEC115 n: signup and the profile", () => {
  it("DEC115 n signup refuses it on the name field, and so does the database trigger", async () => {
    const email = testEmail("reserved");
    const refused = await outcome(async () =>
      signup(
        jsonRequest("/api/auth/signup", await signupBody({ email, name: "إدارة الموقع" }), {
          guest: guestId(),
        }),
        flowContext(flowEnv(), db),
      ),
    );
    expect(refused).toMatchObject({
      code: "VALIDATION_FAILED",
      fieldErrors: [{ field: "name", code: "reserved" }],
    });
    // Past our server, straight to Supabase Auth: the trigger refuses it.
    const direct = await authSignup(email, "إدارة الموقع");
    expect(direct.ok).toBe(false);
    expect(
      await scalar<string>(dbPool(), "select count(*)::text from auth.users where email = $1", [
        email,
      ]),
    ).toBe("0");
  });

  it("DEC115 n API016 refuses a new reserved name; an account that has one keeps it and edits the rest", async () => {
    const member = await signUpMember();
    const { identity } = await memberIdentity(member);
    expect(
      await patchProfile(db, identity, member.id, { display_name: "الدعم الفني" }),
    ).toMatchObject({
      code: "VALIDATION_FAILED",
      fieldErrors: [{ field: "display_name", code: "reserved" }],
    });
    await dbPool().query("update public.profile set display_name = 'المشرف' where id = $1", [
      member.id,
    ]);
    expect(
      await patchProfile(db, identity, member.id, { display_name: "المشرف", locale: "ar" }),
    ).toMatchObject({ status: 200 });
    expect(await patchProfile(db, identity, member.id, { college_id: null })).toMatchObject({
      status: 200,
    });
  });
});
