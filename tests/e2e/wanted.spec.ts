// Task 4.6 (plan/task-4.6.md): wanted requests. FR25 to FR27, UC08, UC09, DEC18, DEC19, DEC87,
// TC11. The layout and axe of /wanted, /wanted/{id}, /wanted/new and /account/wanted at the three
// widths; the flows at 360 only (the rules are tested in integration, as in tasks 4.2 to 4.5).
import { expect, test, type Page } from "@playwright/test";
import { captchaSolved, fillLogin, logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertWanted, rtlAndAxe, uniqueWord } from "./market-helpers.ts";

const ONE_WIDTH = "mobile-360";

function only360(): void {
  test.skip(test.info().project.name !== ONE_WIDTH, "the flow is the same at every width");
}

type Playwright = Parameters<typeof signUpThroughApi>[0];

/** A member signed in on the page. */
async function member(page: Page, playwright: Playwright, baseURL: string | undefined) {
  const email = newEmail("wanted");
  const id = await signUpThroughApi(playwright, baseURL, email);
  await logIn(page, email);
  return { id, email };
}

function card(page: Page, title: string) {
  return page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });
}

async function hydrated(page: Page): Promise<void> {
  await expect(page.locator('[data-hydrated="true"]').first()).toBeAttached();
}

test("FR25 the wanted pages are right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  playwright,
  baseURL,
}) => {
  const { id } = await member(page, playwright, baseURL);
  const word = uniqueWord();
  const title = `مطلوب مروحة مكتب ${word}`;
  const wanted = await insertWanted(id, { title, budgetMinor: 0, urgent: true });

  await page.goto(`/wanted?q=${word}`);
  await expect(page.getByRole("heading", { level: 1, name: "طلبات الشراء" })).toBeVisible();
  await expect(card(page, title)).toContainText("مجاني");
  await expect(card(page, title)).toContainText("عاجل");
  await rtlAndAxe(page);

  await page.goto(`/wanted/${wanted}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByText("هذا طلبك")).toBeVisible();
  await rtlAndAxe(page);

  await page.goto("/wanted/new");
  await expect(page.getByRole("heading", { level: 1, name: "نشر طلب شراء" })).toBeVisible();
  await rtlAndAxe(page);

  await page.goto("/account/wanted");
  await expect(page.getByRole("heading", { level: 1, name: "طلباتي" })).toBeVisible();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await rtlAndAxe(page);
});

test("TC11 publish an urgent free request, find it with «العاجل فقط», mark it found, then reopen it", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  await member(page, playwright, baseURL);
  const word = uniqueWord();
  const title = `مطلوب دباسة ${word}`;

  await page.goto("/wanted/new");
  await page.getByLabel("العنوان").fill(title);
  await page.getByLabel("الفئة").selectOption({ index: 1 });
  await page.getByLabel("الوصف").fill("أحتاج دباسة مكتب بحالة جيدة.");
  await page.getByLabel("مجاني").check();
  await page.getByLabel("طلب عاجل").check();
  await page.getByRole("button", { name: "انشر الطلب" }).click();
  await expect(page.getByText("نُشر طلبك")).toBeVisible();

  await page.goto(`/wanted?q=${word}&urgent=true`);
  await expect(card(page, title)).toContainText("مجاني");
  await expect(card(page, title)).toContainText("عاجل");

  await page.goto("/account/wanted");
  await hydrated(page);
  await card(page, title).getByRole("button", { name: "وجدت ما أريد" }).click();
  await page
    .getByRole("dialog", { name: "وجدت ما تريد؟" })
    .getByRole("button", { name: "نعم، وجدته" })
    .click();
  await expect(page.getByText("نُقل الطلب إلى «وجدته».")).toBeVisible();
  await expect(card(page, title)).toHaveCount(0);

  // Off the public list; its page stays with its state.
  await page.goto(`/wanted?q=${word}`);
  await expect(card(page, title)).toHaveCount(0);

  await page.goto("/account/wanted?status=found");
  await hydrated(page);
  await expect(card(page, title)).toContainText("يمكنك إعادة فتحه مرة واحدة حتى");
  await card(page, title).getByRole("button", { name: "إعادة فتح" }).click();
  await page
    .getByRole("dialog", { name: "إعادة فتح الطلب؟" })
    .getByRole("button", { name: "أعد فتحه" })
    .click();
  await expect(page.getByText("أُعيد فتح الطلب.")).toBeVisible();

  await page.goto("/account/wanted");
  await expect(card(page, title)).toContainText("أُعيد فتحه مرة، ولا يمكن إعادة فتحه مرة أخرى.");
});

test("UC08 the form shows every field error, and «مجاني» is a choice apart from «بلا ميزانية محددة»", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  await member(page, playwright, baseURL);
  await page.goto("/wanted/new");
  await expect(page.getByLabel("بلا ميزانية محددة")).toBeChecked();
  await page.getByLabel("مبلغ محدد").check();
  await page.getByLabel("المبلغ بالريال").fill("0");
  await page.getByRole("button", { name: "انشر الطلب" }).click();
  await expect(page.getByText("اكتب عنوان الطلب.")).toBeVisible();
  await expect(page.getByText("اختر فئة الطلب.")).toBeVisible();
  await expect(page.getByText("المبلغ أكبر من صفر. للطلب بلا مقابل اختر «مجاني».")).toBeVisible();
  await expect(page.getByLabel("العنوان")).toBeFocused();
});

test("UC08 a guest is sent to sign in and comes back to the form", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const email = newEmail("wanted-guest");
  await signUpThroughApi(playwright, baseURL, email);
  await page.goto("/wanted/new");
  await expect(page).toHaveURL(/\/login\?next=/);
  await fillLogin(page, email);
  await captchaSolved(page);
  await page.getByRole("button", { name: "دخول", exact: true }).click();
  await expect(page).toHaveURL(/\/wanted\/new$/);
  await expect(page.getByRole("heading", { level: 1, name: "نشر طلب شراء" })).toBeVisible();
});
