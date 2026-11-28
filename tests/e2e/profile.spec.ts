// Task 4.7 (plan/task-4.7.md): the public profile and the avatar, with real uploads to the local
// Storage and the worker of playwright.config.ts (avatar.publish). FR14, UC04, FR61, DEC54, DEC88,
// TC05, TC75. The layout and axe of /profile/{id} (each tab) and /account/profile at the three
// widths; the flows at 360 only (the rules are tested in integration, as in tasks 4.2 to 4.6).
import { expect, test, type Page } from "@playwright/test";
import { png } from "../fixtures/images/index.ts";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import {
  insertListing,
  insertListings,
  insertWanted,
  rtlAndAxe,
  sql,
  uniqueWord,
} from "./market-helpers.ts";

const ONE_WIDTH = "mobile-360";

function only360(): void {
  test.skip(test.info().project.name !== ONE_WIDTH, "the flow is the same at every width");
}

type Playwright = Parameters<typeof signUpThroughApi>[0];

/** A member signed in on the page. */
async function member(page: Page, playwright: Playwright, baseURL: string | undefined) {
  const email = newEmail("profile");
  const id = await signUpThroughApi(playwright, baseURL, email);
  await logIn(page, email);
  return { id, email };
}

async function displayName(id: string): Promise<string> {
  const [row] = await sql<{ display_name: string }>(
    "select display_name from public.profile where id = $1",
    [id],
  );
  return row?.display_name ?? "";
}

function tab(page: Page, name: string) {
  return page.getByRole("navigation", { name: "أقسام الملف" }).getByRole("link", { name });
}

test("FR14 the public profile and the avatar section are right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  playwright,
  baseURL,
}) => {
  const { id } = await member(page, playwright, baseURL);
  const word = uniqueWord();
  await insertListing(id, { title: `مكتبة صغيرة ${word}` });
  await insertListing(id, { title: `آلة حاسبة ${word}`, status: "sold" });
  await insertWanted(id, { title: `مطلوب حامل كتب ${word}` });

  await page.goto(`/profile/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: await displayName(id) })).toBeVisible();
  await expect(page.getByText("بائع جديد")).toBeVisible();
  await expect(page.getByText("هذا ملفك العام كما يراه الآخرون.")).toBeVisible();
  await expect(page.getByRole("heading", { name: `مكتبة صغيرة ${word}` })).toBeVisible();
  await rtlAndAxe(page);

  for (const [name, title] of [
    ["المباعة", `آلة حاسبة ${word}`],
    ["طلبات الشراء", `مطلوب حامل كتب ${word}`],
  ] as const) {
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await rtlAndAxe(page);
  }
  await tab(page, "التقييمات").click();
  await expect(page.getByText("لا تقييمات بعد.")).toBeVisible();
  await rtlAndAxe(page);

  await page.goto("/account/profile");
  await expect(page.getByRole("heading", { level: 2, name: "الصورة الشخصية" })).toBeVisible();
  await rtlAndAxe(page);
});

test("DEC88 upload an avatar, see it on the profile and the listing page, then remove it", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  only360();
  const { id } = await member(page, playwright, baseURL);
  const listing = await insertListing(id, { title: `حقيبة ظهر ${uniqueWord()}` });
  const name = await displayName(id);

  await page.goto("/account/profile");
  const input = page.getByLabel("اختر صورة");
  await expect(input).toBeEnabled();
  await input.setInputFiles({
    name: "صورتي.png",
    mimeType: "image/png",
    buffer: await png(300, 400),
  });
  await expect(page.getByText("جاهزة", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "حفظ الصورة" }).click();
  await expect(page.getByText("حُفظت الصورة.")).toBeVisible();

  // avatar.publish runs in the worker: the initial until the public copies exist.
  const avatar = page.locator(`header img[src*="/media-public/"]`);
  await expect(async () => {
    await page.goto(`/profile/${id}`);
    await expect(avatar).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });

  await page.goto(`/listing/${listing}`);
  const seller = page.getByRole("region", { name: "البائع" });
  await expect(seller.locator('img[src*="/media-public/"]')).toBeVisible();
  await seller.getByRole("link", { name }).click();
  await expect(page).toHaveURL(new RegExp(`/profile/${id}$`));

  await page.goto("/account/profile");
  await page.getByRole("button", { name: "إزالة الصورة" }).click();
  await expect(page.getByText("أُزيلت الصورة.")).toBeVisible();
  await page.goto(`/profile/${id}`);
  await expect(avatar).toHaveCount(0);
});

test("owner item d: «أظهر المزيد» is a plain link to the next page, and a guest's favorite asks to sign in", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const email = newEmail("profile-guest");
  const id = await signUpThroughApi(playwright, baseURL, email);
  const word = uniqueWord();
  // 22 cards, «دفتر 21» the newest: the first page has 20, the second the last two.
  await insertListings(
    id,
    Array.from({ length: 22 }, (_, index) => ({
      title: `دفتر ${String(index)} ${word}`,
      ageSeconds: (22 - index) * 60,
    })),
  );

  await page.goto(`/profile/${id}`);
  await expect(page.getByRole("heading", { name: `دفتر 21 ${word}` })).toBeVisible();
  // Without JavaScript the link itself opens the next page (?cursor=).
  const href = await page.getByRole("link", { name: "أظهر المزيد" }).getAttribute("href");
  expect(href).toMatch(new RegExp(`^/profile/${id}\\?cursor=`));
  await page.goto(href ?? "");
  await expect(page.getByRole("heading", { name: `دفتر 1 ${word}` })).toBeVisible();
  await expect(page.getByRole("heading", { name: `دفتر 21 ${word}` })).toHaveCount(0);

  await page.goto(`/profile/${id}`);
  await page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: `دفتر 21 ${word}` }) })
    .getByRole("link", { name: /سجّل الدخول/ })
    .click();
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("DEC88 a suspended member's profile is the generic «غير متاح» page", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const email = newEmail("profile-hidden");
  const id = await signUpThroughApi(playwright, baseURL, email);
  await sql(
    "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1",
    [id],
  );
  // Under app/loading.tsx the status stays 200 after streaming: test what the visitor sees.
  await page.goto(`/profile/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "هذه الصفحة غير متاحة" })).toBeVisible();
  const api = await page.request.get(`/api/profile/${id}`);
  expect(api.status()).toBe(404);
  // "me" is API016's own route, never a profile id.
  expect((await page.request.get("/api/profile/me")).status()).toBe(405);
});
