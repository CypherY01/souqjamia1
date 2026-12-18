// Task 7.1 (plan/task-7.1.md, DEC109): the admin panel in the browser. FR54, FR77, DEC29, DEC38,
// DEC109 a, c, e, f and h, TC57, API100 to API102. The layout and axe of /admin and /admin/roles
// at the three widths; the flows at 360. The rules are tested in integration
// (tests/integration/admin-roles.test.ts).
import { expect, test, type Page } from "@playwright/test";
import {
  captchaSolved,
  logIn,
  newEmail,
  openAccountMenu,
  PASSWORD,
  signUpThroughApi,
} from "./auth-helpers.ts";
import { rtlAndAxe, sql } from "./market-helpers.ts";

type Playwright = Parameters<typeof signUpThroughApi>[0];

const members: string[] = [];

function only360(): void {
  test.skip(test.info().project.name !== "mobile-360", "the flow is the same at every width");
}

async function account(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<{ id: string; email: string }> {
  const email = newEmail("admin");
  const id = await signUpThroughApi(playwright, baseURL, email, name);
  members.push(id);
  return { id, email };
}

/** The bootstrap's insert, under its maintenance setting (DEC109 d), for a test account. */
async function makeOwner(id: string): Promise<void> {
  await sql(
    `insert into public.role_grant (user_id, role, granted_by, reason)
     select $1::uuid, 'owner', null, 'e2e owner'
       from (select set_config('app.role_maintenance', 'on', true)) s`,
    [id],
  );
}

async function makeModerator(id: string, ownerId: string): Promise<void> {
  await sql(
    `insert into public.role_grant (user_id, role, granted_by, reason)
     values ($1, 'moderator', $2, 'e2e moderator')`,
    [id, ownerId],
  );
}

test.afterAll(async () => {
  await sql(
    `with s as materialized (select set_config('app.role_maintenance', 'on', true) as v)
     delete from public.role_grant g using s where g.user_id = any($1::uuid[])`,
    [members],
  );
  await sql("delete from app.admin_session where user_id = any($1::uuid[])", [members]);
});

async function ownerSignedIn(
  page: Page,
  playwright: Playwright,
  baseURL: string | undefined,
): Promise<{ id: string; email: string }> {
  const owner = await account(playwright, baseURL, "مالك اختبار اللوحة");
  await makeOwner(owner.id);
  await logIn(page, owner.email);
  return owner;
}

/** The tab title of the generic 404 page (app/not-found.tsx), read from an unknown path. */
async function notFoundTitle(page: Page): Promise<string> {
  await page.goto("/no-such-page-for-the-admin-test");
  const title = await page.title();
  expect(title).toBe("هذه الصفحة غير متاحة · سوق الجامعة");
  return title;
}

test("DEC109 h a member without a role gets the generic 404 at /admin, and no menu link", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const member = await account(playwright, baseURL, "عضو بلا دور");
  await logIn(page, member.email);
  const generic = await notFoundTitle(page);
  // Owner review of 7.1, item 2: the tab title is the generic 404 page's, exactly.
  await page.goto("/admin/roles");
  await expect(page).toHaveTitle(generic);
  await page.goto("/admin");
  await expect(page).toHaveTitle(generic);
  await expect(page.getByRole("heading", { name: "لوحة الإدارة" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("هذه الصفحة غير متاحة");
  await page.goto("/");
  await openAccountMenu(page);
  await expect(page.getByRole("link", { name: "لوحة الإدارة" })).toHaveCount(0);
});

test("DEC109 a the owner signs in with email and password and opens the panel", async ({
  page,
  playwright,
  baseURL,
}) => {
  await ownerSignedIn(page, playwright, baseURL);
  await openAccountMenu(page);
  await page.getByRole("link", { name: "لوحة الإدارة" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  // Owner review of 7.1, item 3: every admin tab title ends with the site name.
  await expect(page).toHaveTitle("لوحة الإدارة · سوق الجامعة");
  await expect(page.getByRole("heading", { level: 1, name: "لوحة الإدارة" })).toBeVisible();
  await expect(page.getByText("دورك: المالك")).toBeVisible();
  await expect(page.getByText("تنتهي جلسة الإدارة في")).toBeVisible();
  const nav = page.getByRole("navigation", { name: "أقسام لوحة الإدارة" });
  await expect(nav.getByRole("link", { name: "الرئيسية" })).toHaveAttribute("aria-current", "page");
  await rtlAndAxe(page);
  await nav.getByRole("link", { name: "الأدوار" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "الأدوار" })).toBeVisible();
  await expect(page).toHaveTitle("الأدوار · سوق الجامعة");
  // Owner review of 7.1, item 1: the bootstrap reason is Arabic text, not the stored marker.
  await expect(page.getByText("التهيئة الأولى للمالك").first()).toBeVisible();
  await expect(page.getByText("owner_bootstrap")).toHaveCount(0);
  await rtlAndAxe(page);
});

test("API101 and API102 the owner grants the moderator role from a profile link, then revokes it", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  await ownerSignedIn(page, playwright, baseURL);
  const member = await account(playwright, baseURL, "مرشح للإشراف");
  await page.goto("/admin/roles");

  // The form says what is missing, next to each field.
  await page.getByRole("button", { name: "امنح دور المشرف" }).click();
  await expect(page.getByText("الصق رابط الملف العام كما هو، أو معرّف العضو.")).toBeVisible();

  await page
    .getByLabel("رابط الملف العام للعضو أو معرّفه")
    .fill(`${baseURL ?? ""}/profile/${member.id}`);
  await page.getByLabel("السبب", { exact: true }).fill("مشرف للتجربة");
  await page.getByRole("button", { name: "امنح دور المشرف" }).click();
  await expect(page.getByText("مُنح دور المشرف.")).toBeVisible();
  const card = page.getByRole("article", { name: "مرشح للإشراف" });
  await expect(card.getByText("المشرف", { exact: true })).toBeVisible();
  await expect(card.getByText("مشرف للتجربة")).toBeVisible();

  await card.getByRole("button", { name: "اسحب الدور" }).click();
  const dialog = page.getByRole("dialog", { name: "سحب دور المشرف" });
  await dialog.getByRole("button", { name: "اسحب الدور" }).click();
  await expect(dialog.getByText("اكتب السبب.")).toBeVisible();
  await dialog.getByLabel("سبب السحب").fill("انتهت التجربة");
  await dialog.getByRole("button", { name: "اسحب الدور" }).click();
  await expect(page.getByText("سُحب الدور.")).toBeVisible();
  const history = page.getByRole("region", { name: "الأدوار المسحوبة" });
  await expect(history.getByText("انتهت التجربة")).toBeVisible();
  await rtlAndAxe(page);
});

test("DEC38 an ended admin session asks for the password, and the panel opens again", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const owner = await ownerSignedIn(page, playwright, baseURL);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { level: 1, name: "لوحة الإدارة" })).toBeVisible();
  await sql(
    "update app.admin_session set last_seen_at = now() - interval '31 minutes' where user_id = $1",
    [owner.id],
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "أدخل كلمة المرور لفتح لوحة الإدارة" }),
  ).toBeVisible();
  await expect(page.getByText(/انتهت جلسة الإدارة/)).toBeVisible();
  await expect(page).toHaveTitle("لوحة الإدارة · سوق الجامعة");
  await rtlAndAxe(page);
  await page.getByLabel("كلمة المرور الحالية", { exact: true }).fill(PASSWORD);
  await captchaSolved(page);
  await page.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "لوحة الإدارة" })).toBeVisible();
  // The member's own session never ended.
  await page.goto("/account");
  await expect(page).toHaveURL(/\/account$/);
});

test("TC57 a moderator has the panel without «الأدوار», and /admin/roles is the generic 404", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const owner = await account(playwright, baseURL, "مالك للمشرف");
  await makeOwner(owner.id);
  const moderator = await account(playwright, baseURL, "مشرف اختبار");
  await makeModerator(moderator.id, owner.id);
  await logIn(page, moderator.email);
  await page.goto("/admin");
  await expect(page.getByText("دورك: المشرف")).toBeVisible();
  const nav = page.getByRole("navigation", { name: "أقسام لوحة الإدارة" });
  await expect(nav.getByRole("link", { name: "الأدوار" })).toHaveCount(0);
  await expect(page).toHaveTitle("لوحة الإدارة · سوق الجامعة");
  await page.goto("/admin/roles");
  await expect(page.getByRole("heading", { level: 1, name: "الأدوار" })).toHaveCount(0);
  await expect(page).toHaveTitle("هذه الصفحة غير متاحة · سوق الجامعة");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("هذه الصفحة غير متاحة");
});
