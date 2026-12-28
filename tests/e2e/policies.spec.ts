// Task 7.8 (FR46, DEC118): the policy pages at 360, 768 and 1440 px, the footer and signup links,
// and a new policy version for a member (DEC36, DEC69, DEC81).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { changeMember, logIn, newEmail, signUpThroughApi, WCAG_22_AA } from "./auth-helpers.ts";

const CONTACT = "contact@souqjamia1.test";
const PAGES = [
  { path: "/terms", title: "شروط الاستخدام", version: true },
  { path: "/privacy", title: "سياسة الخصوصية", version: true },
  { path: "/guidelines", title: "إرشادات المجتمع", version: false },
] as const;

async function noSideScroll(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

async function axe(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  expect(
    results.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
  ).toEqual([]);
}

for (const { path, title, version } of PAGES) {
  test(`TC24 TC68 ${path}: summary, contents, contact, no sideways scroll, WCAG 2.2 AA`, async ({
    page,
  }, info) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(`${title} · سوق الجامعة`);
    const text = page.locator("[data-policy]");
    await expect(text.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(text.getByRole("heading", { level: 2, name: "الملخص" })).toBeVisible();
    await expect(text.getByText("28 ديسمبر 2026")).toBeVisible();
    await expect(text.getByText("trial-1", { exact: true })).toHaveCount(version ? 1 : 0);
    await expect(text.locator(`a[href="mailto:${CONTACT}"]`).first()).toBeVisible();
    await noSideScroll(page);

    // The contents: folded below 1280 px, beside the text above; every link has its section.
    const fold = page.locator("[data-policy-contents]");
    const wide = info.project.name === "desktop-1440";
    if (wide) await expect(fold).toBeHidden();
    else {
      await expect(fold).not.toHaveAttribute("open");
      await fold.locator("summary").press("Enter");
      await expect(fold).toHaveAttribute("open");
    }
    const links = (wide ? page.getByRole("navigation", { name: "المحتويات" }) : fold).getByRole(
      "link",
    );
    const targets = await links.evaluateAll((all) => all.map((a) => a.getAttribute("href") ?? ""));
    expect(targets.length).toBeGreaterThan(4);
    for (const target of targets) await expect(page.locator(target)).toHaveCount(1);
    await links.last().click();
    await expect(page.locator(targets.at(-1) ?? "")).toBeInViewport();
    await noSideScroll(page);
    await axe(page);
  });
}

test("the policy tables keep their roles and labels as cards on a phone", async ({
  page,
}, info) => {
  await page.goto("/privacy");
  const table = page.getByRole("table").nth(1);
  await expect(table.getByRole("columnheader")).toHaveCount(2);
  const row = table.getByRole("row").filter({ hasText: "بيانات الحساب" });
  await expect(row.getByRole("rowheader")).toHaveText("بيانات الحساب");
  const label = row.getByRole("cell").locator("span").first();
  await expect(label).toHaveText("المدة");
  if (info.project.name === "mobile-360") await expect(label).toBeVisible();
  else await expect(label).toBeHidden();
});

test("a policy page reads and its contents open before the site's scripts load", async ({
  page,
}) => {
  // As on every page, React's inline script places the streamed text (task 4.0); with scripts
  // turned off in the browser the page stays on its loading state.
  await page.route("**/_next/static/chunks/*.js", (route) => route.abort());
  for (const { path, title } of PAGES) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "الملخص" })).toBeVisible();
  }
});

test("DEC103 DEC118 every footer link opens a page, and its section exists", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  const help = footer.getByRole("region", { name: "القواعد والمساعدة" });
  await expect(help.getByRole("link")).toHaveText([
    "شروط الاستخدام",
    "سياسة الخصوصية",
    "إرشادات المجتمع",
    "نصائح السلامة",
    "تواصل معنا",
  ]);
  await expect(footer.getByText("كيف يعمل")).toHaveCount(0);
  const hrefs = await footer
    .getByRole("link")
    .evaluateAll((all) => all.map((a) => a.getAttribute("href") ?? ""));
  for (const href of hrefs) {
    const [path = "", hash] = href.split("#");
    const response = await request.get(path);
    expect(response.status(), href).toBe(200);
    if (hash !== undefined) expect(await response.text()).toContain(`id="${hash}"`);
  }
  await help.getByRole("link", { name: "نصائح السلامة" }).click();
  await expect(page).toHaveURL(/\/guidelines#safety$/);
  await expect(page.getByRole("heading", { name: "4. احمِ نفسك من الاحتيال" })).toBeInViewport();
});

test("signup: each policy opens in a new tab and nothing typed is lost", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("الاسم", { exact: true }).fill("عضو يقرأ الشروط");
  for (const [name, path] of [
    ["اقرأ شروط الاستخدام", "/terms"],
    ["اقرأ سياسة الخصوصية", "/privacy"],
  ] as const) {
    const opened = page.waitForEvent("popup");
    await page.getByRole("link", { name: new RegExp(name) }).click();
    const tab = await opened;
    await expect(tab).toHaveURL(new RegExp(`${path}$`));
    await expect(tab.getByRole("heading", { level: 1 })).toBeVisible();
    await tab.close();
  }
  await expect(page.getByLabel("الاسم", { exact: true })).toHaveValue("عضو يقرأ الشروط");
});

test("DEC36 DEC69 DEC81 a new version: messages wait, public pages and deletion stay, agreement restores", async ({
  page,
  playwright,
  baseURL,
}) => {
  const email = newEmail("policies");
  const id = await signUpThroughApi(playwright, baseURL, email, "عضو النسخة الجديدة");
  await logIn(page, email);
  await changeMember(id, "delete from public.policy_acknowledgment where user_id = $1");

  await page.goto("/messages");
  await expect(
    page.getByText("تغيّرت الشروط أو سياسة الخصوصية. أقرّ بها من صفحة الحساب، ثم تستعمل الرسائل."),
  ).toBeVisible();
  await page.goto("/market");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.goto("/account/delete");
  await expect(page.getByRole("heading", { level: 1, name: "حذف الحساب" })).toBeVisible();
  await expect(page.getByText("ماذا يحدث عند الحذف")).toBeVisible();

  await page.goto("/account");
  await expect(page.getByText("تحدّثت الشروط أو سياسة الخصوصية")).toBeVisible();
  await expect(page.getByRole("heading", { name: "ما الذي تغيّر" })).toBeVisible();
  await expect(page.getByRole("link", { name: "تستطيع حذف حسابك" })).toHaveAttribute(
    "href",
    "/account/delete",
  );
  for (const [name, path] of [
    ["اقرأ شروط الاستخدام", "/terms"],
    ["اقرأ سياسة الخصوصية", "/privacy"],
  ] as const)
    await expect(page.getByRole("link", { name: new RegExp(name) })).toHaveAttribute("href", path);
  await noSideScroll(page);
  await axe(page);
  await page.getByLabel("أوافق على شروط الاستخدام").check();
  await page.getByLabel("قرأت سياسة الخصوصية").check();
  await page.getByRole("button", { name: "موافقة" }).click();
  await expect(page.getByText("تحدّثت الشروط أو سياسة الخصوصية")).toHaveCount(0);
  await page.goto("/messages");
  await expect(page.getByText("تغيّرت الشروط أو سياسة الخصوصية.")).toHaveCount(0);
});

test("a suspended member reads the policies", async ({ page, playwright, baseURL }) => {
  const email = newEmail("policies-suspended");
  const id = await signUpThroughApi(playwright, baseURL, email);
  await logIn(page, email);
  await changeMember(
    id,
    "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1",
  );
  await page.goto("/terms");
  await expect(page.getByRole("heading", { level: 1, name: "شروط الاستخدام" })).toBeVisible();
});
