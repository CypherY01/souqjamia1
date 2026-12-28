// Tasks 7.1 and m3 (plan/task-7.1.md, plan/task-m3.md, DEC109, DEC117): the admin panel in the
// browser. FR54, FR77, DEC29, DEC38, DEC109 a, c, e, f and h, DEC117 a, b, c, i, j, l, m and s, TC57,
// TC67, API100 to API102. The layout and axe of the home, the roles, «أضف مشرفاً» and «صلاحياتك» at
// the three widths; the flows at 360. The rules are tested in integration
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
import { agePassword } from "../support/aged-password.ts";
import { rtlAndAxe, sql, uniqueWord } from "./market-helpers.ts";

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

const adminNav = (page: Page) => page.getByRole("navigation", { name: "أقسام لوحة الإدارة" });

/** DEC117 a: every section in one row at the bottom of a phone; never a wider page. */
async function oneRowNav(page: Page, sections: number): Promise<void> {
  const items = adminNav(page).getByRole("listitem");
  await expect(items).toHaveCount(sections);
  const boxes = await items.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return { top: Math.round(box.top), bottom: Math.round(box.bottom), height: box.height };
    }),
  );
  expect(new Set(boxes.map((box) => box.top)).size).toBe(1);
  expect(boxes[0]?.bottom).toBeLessThanOrEqual(800);
  expect(boxes[0]?.bottom).toBeGreaterThan(780);
  for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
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
  await expect(page.locator("[data-admin-frame]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("هذه الصفحة غير متاحة");
  // Task m3: the generic 404 keeps the site's own header, not the panel's.
  await expect(page.locator("header:visible")).toHaveCount(1);
  await expect(page.getByText("وضع الإدارة")).toHaveCount(0);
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
  await expect(
    page.getByRole("heading", { level: 1, name: "أهلاً مالك اختبار اللوحة" }),
  ).toBeVisible();
  // DEC117: the panel's own header alone: no site search, no «أضف إعلاناً», no site footer.
  await expect(page.getByText("وضع الإدارة")).toBeVisible();
  await expect(page.getByRole("link", { name: "ارجع للموقع" })).toHaveAttribute("href", "/");
  await expect(page.locator("header:visible")).toHaveCount(1);
  await expect(page.getByRole("search")).toHaveCount(0);
  await expect(page.getByRole("contentinfo")).toHaveCount(0);
  await expect(page.getByText("دورك: المالك.")).toBeVisible();
  const nav = adminNav(page);
  if (test.info().project.name === "mobile-360") await oneRowNav(page, 5);
  await expect(nav.getByRole("link", { name: "الرئيسية" })).toHaveAttribute("aria-current", "page");
  await rtlAndAxe(page);
  await nav.getByRole("link", { name: "الأدوار" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "الأدوار" })).toBeVisible();
  await expect(page).toHaveTitle("الأدوار · سوق الجامعة");
  // Owner review of 7.1, item 1: the bootstrap's stored marker is never shown.
  await expect(page.locator("[data-role-grant='owner']").first()).toBeVisible();
  await expect(page.getByText("owner_bootstrap")).toHaveCount(0);
  await rtlAndAxe(page);
  await page.goto("/admin/permissions");
  await expect(page.getByRole("heading", { level: 1, name: "صلاحياتك" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "المالك (أنت)" })).toBeVisible();
  await expect(page.getByText("تنتهي جلسة الإدارة بعد 30 دقيقة بلا استعمال")).toBeVisible();
  await rtlAndAxe(page);
});

test("DEC117 c the welcome closes from the keyboard and stays closed after a reload", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  await ownerSignedIn(page, playwright, baseURL);
  await page.goto("/admin");
  const welcome = page.locator("[data-admin-welcome]");
  await expect(welcome).toBeVisible();
  await page.getByRole("button", { name: "أغلق الترحيب" }).focus();
  await page.keyboard.press("Enter");
  await expect(welcome).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-home-stat='reports']")).toBeVisible();
  await expect(welcome).toHaveCount(0);
  await page.getByRole("link", { name: "صلاحياتك" }).click();
  await expect(page).toHaveURL(/\/admin\/permissions$/);
});

test("API101 and API102 the owner adds a moderator in three steps, then revokes the role", async ({
  page,
  playwright,
  baseURL,
}) => {
  await ownerSignedIn(page, playwright, baseURL);
  const name = `مرشح ${uniqueWord()}`;
  const member = await account(playwright, baseURL, name);
  await page.goto("/admin/roles");
  await page.getByRole("link", { name: "أضف مشرفاً" }).click();
  await expect(page).toHaveURL(/\/admin\/roles\/add$/);
  await expect(page).toHaveTitle("أضف مشرفاً · سوق الجامعة");
  const search = page.getByLabel("اسم العضو");
  await search.fill(name);
  await search.press("Enter");
  await expect(page.locator("[data-candidate]")).toHaveCount(1);
  await rtlAndAxe(page);
  await page.getByRole("link", { name: `اختر ${name}` }).click();

  await expect(page.locator(`[data-chosen-member="${member.id}"]`)).toBeVisible();
  await expect(page.locator("[aria-current='step']")).toContainText("الصلاحيات");
  await expect(page.getByRole("heading", { name: "لا يستطيع", exact: true })).toBeVisible();
  await rtlAndAxe(page);
  await page.getByRole("link", { name: "التالي" }).click();

  await expect(page.getByText(`سيصير ${name} مشرفاً من الآن`)).toBeVisible();
  // The step says what is missing; nothing was granted.
  await page.getByRole("button", { name: "أضف المشرف" }).click();
  await expect(page.getByText("اكتب السبب.")).toBeVisible();
  await page.getByRole("button", { name: "يساعد في مراجعة البلاغات" }).click();
  await expect(page.getByLabel("سبب الإضافة")).toHaveValue("يساعد في مراجعة البلاغات");
  await rtlAndAxe(page);
  await page.getByRole("button", { name: "أضف المشرف" }).click();
  await expect(page.getByText(`صار ${name} مشرفاً.`)).toBeVisible();
  await page.getByRole("link", { name: "ارجع إلى الأدوار" }).click();

  const row = page.locator("[data-role-grant='moderator']").filter({ hasText: name });
  await expect(row.getByText("المشرف", { exact: true })).toBeVisible();
  await expect(row).toContainText("يساعد في مراجعة البلاغات");
  // Who has the role now cannot be added again, with why.
  await page.goto(`/admin/roles/add?member=${member.id}&step=3`);
  await expect(page.getByText("لا يُضاف: هو مشرف الآن")).toBeVisible();
  await expect(page.getByRole("button", { name: "أضف المشرف" })).toHaveCount(0);

  await page.goto("/admin/roles");
  await row.getByRole("button", { name: "اسحب الدور" }).click();
  const dialog = page.getByRole("dialog", { name: "سحب دور المشرف" });
  await dialog.getByRole("button", { name: "اسحب الدور" }).click();
  await expect(dialog.getByText("اكتب السبب.")).toBeVisible();
  await dialog.getByLabel("سبب السحب").fill("انتهت التجربة");
  await dialog.getByRole("button", { name: "اسحب الدور" }).click();
  await expect(page.getByText("سُحب الدور.")).toBeVisible();
  // DEC117 j: folded until asked for.
  const revoked = page.locator("[data-roles-revoked]");
  const past = revoked.locator("li").filter({ hasText: name });
  await expect(past).toBeHidden();
  await revoked.locator("summary").click();
  await expect(past).toContainText("سبب السحب: انتهت التجربة");
  await rtlAndAxe(page);
});

test("DEC117 m with an active moderator the owner sees the assignment, on an open case only", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const owner = await ownerSignedIn(page, playwright, baseURL);
  const reporter = await account(playwright, baseURL, "مبلّغ اختبار اللوحة");
  const target = await account(playwright, baseURL, "عضو اختبار اللوحة");
  const rows = await sql<{ id: string }>(
    `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason, target_label)
     values ($1, 'user', $2, $2, 'spam', 'عضو اختبار اللوحة') returning id::text`,
    [reporter.id, target.id],
  );
  const id = rows[0]?.id ?? "";
  try {
    // The owner alone is not testable here: other tests keep moderators of their own at the same
    // time. The server's answer is in admin-home.test.ts and the look in the gallery test below.
    const moderator = await account(playwright, baseURL, "مشرف اختبار اللوحة");
    await makeModerator(moderator.id, owner.id);
    await page.goto("/admin");
    await expect(page.getByRole("link", { name: "البلاغات المسندة لي" })).toBeVisible();
    await page.goto("/admin/reports");
    await expect(page.getByRole("link", { name: "بلا مسند", exact: true })).toBeVisible();
    await page.goto(`/admin/reports/${id}`);
    await expect(page.getByRole("button", { name: "خذ القضية" })).toBeVisible();
  } finally {
    await sql(
      `update public.report set status = 'dismissed', closed_at = now(), decision = 'dismiss',
              decision_reason = 'e2e cleanup', decided_by = reporter_id, version = version + 1
        where id = $1`,
      [id],
    );
  }
  // A closed case has nothing to take.
  await page.goto(`/admin/reports/${id}`);
  await expect(page.locator("[data-admin-case='dismissed']")).toBeVisible();
  await expect(page.getByRole("button", { name: "خذ القضية" })).toHaveCount(0);
});

test("DEC117 m and s the gallery: no reports is one line beside a zero; one reviewer, no column", async ({
  page,
}) => {
  await page.goto("/dev/ui");
  await expect(page.locator("[data-home-no-reports]")).toHaveText("لا بلاغات تنتظرك");
  await expect(page.locator("[data-home-stat='suspended']")).toContainText("0");
  const alone = page.getByText("الطابور بمراجع واحد").locator("+ *");
  await expect(alone.locator("[data-admin-report]")).toHaveCount(1);
  await expect(alone).not.toContainText("بلا مسند");
  await expect(alone).not.toContainText("المسند إليه");
});

test("DEC38 an ended admin session asks for the password, and the panel opens again", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const owner = await ownerSignedIn(page, playwright, baseURL);
  await page.goto("/admin");
  await expect(
    page.getByRole("heading", { level: 1, name: "أهلاً مالك اختبار اللوحة" }),
  ).toBeVisible();
  await sql(
    "update app.admin_session set last_seen_at = now() - interval '31 minutes' where user_id = $1",
    [owner.id],
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "أدخل كلمة المرور لفتح لوحة الإدارة" }),
  ).toBeVisible();
  // One line under the title, nothing else (DEC117).
  await expect(
    page.getByText("انتهت جلسة الإدارة بعد 30 دقيقة بلا استعمال أو 8 ساعات.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("أكّد كلمة مرورك")).toHaveCount(0);
  await expect(page.getByText(/5 دقائق|الخمس/)).toHaveCount(0);
  await expect(page).toHaveTitle("لوحة الإدارة · سوق الجامعة");
  await rtlAndAxe(page);
  await page.getByLabel("كلمة المرور الحالية", { exact: true }).fill(PASSWORD);
  await captchaSolved(page);
  await page.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "أهلاً مالك اختبار اللوحة" }),
  ).toBeVisible();
  // The member's own session never ended.
  await page.goto("/account");
  await expect(page).toHaveURL(/\/account$/);
});

test("DEC118 the first opening of the panel asks for the password with the title and the field only", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const owner = await ownerSignedIn(page, playwright, baseURL);
  await agePassword(page.context(), owner.id);
  await page.goto("/admin");
  const form = page.getByRole("form", { name: "أدخل كلمة المرور لفتح لوحة الإدارة" });
  await expect(form).toBeVisible();
  await expect(page.getByText("أكّد كلمة مرورك")).toHaveCount(0);
  await expect(page.getByText(/5 دقائق|الخمس|انتهت جلسة/)).toHaveCount(0);
  await rtlAndAxe(page);
  await page.getByLabel("كلمة المرور الحالية", { exact: true }).fill(PASSWORD);
  await captchaSolved(page);
  await page.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "أهلاً مالك اختبار اللوحة" }),
  ).toBeVisible();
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
  await expect(page.getByText("دورك: المشرف.")).toBeVisible();
  await expect(adminNav(page).getByRole("link", { name: "الأدوار" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "أضف مشرفاً" })).toHaveCount(0);
  await oneRowNav(page, 4);
  await rtlAndAxe(page);
  // Task m3 (TC67): the new pages too: «صلاحياتك» for both roles, «أضف مشرفاً» for the owner only.
  await page.goto("/admin/permissions");
  await expect(page.getByRole("columnheader", { name: "المشرف (أنت)" })).toBeVisible();
  await page.goto("/admin/roles/add");
  await expect(page.getByLabel("اسم العضو")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("هذه الصفحة غير متاحة");
  await page.goto("/admin");
  await expect(page).toHaveTitle("لوحة الإدارة · سوق الجامعة");
  await page.goto("/admin/roles");
  await expect(page.getByRole("heading", { level: 1, name: "الأدوار" })).toHaveCount(0);
  await expect(page).toHaveTitle("هذه الصفحة غير متاحة · سوق الجامعة");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("هذه الصفحة غير متاحة");
});
