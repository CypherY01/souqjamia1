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
  // Owner review 2 of m2 (item 4): the member sees the new picture at once (the chosen file),
  // with one message, then the page shows the public copy by itself, without a reload.
  const section = page.getByRole("region", { name: "الصورة الشخصية" });
  await expect(section.locator("img[data-avatar-local]")).toHaveAttribute("src", /^blob:/);
  await expect(page.locator("[data-profile-feedback]")).toHaveCount(1);
  await expect(page.locator("[data-profile-feedback]")).toContainText(
    "حُفظت الصورة، وتظهر للآخرين خلال لحظات.",
  );
  await expect(section.locator('img[src*="/media-public/"]')).toBeVisible({ timeout: 30_000 });
  await expect(section.locator("img[data-avatar-local]")).toHaveCount(0);
  await expect(page.locator("[data-profile-feedback]")).toHaveText("حُفظت الصورة.");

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

/** Picks an image in the avatar form and waits until it is ready to save. */
async function chooseAvatar(page: Page): Promise<void> {
  const input = page.getByLabel("اختر صورة");
  await expect(input).toBeEnabled();
  await input.setInputFiles({
    name: "صورتي.png",
    mimeType: "image/png",
    buffer: await png(320, 320),
  });
  await expect(page.getByText("جاهزة", { exact: true })).toBeVisible({ timeout: 30_000 });
}

test("owner review 2 of m2: a late avatar says so once, and «تحقق الآن» shows it when it is ready", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  only360();
  await page.clock.install();
  await member(page, playwright, baseURL);
  // API015 answers as if the public copies were never made, until the route is removed.
  const late = "**/api/me";
  await page.route(late, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { data: Record<string, unknown> };
    await route.fulfill({ response, json: { ...body, data: { ...body.data, avatar: null } } });
  });
  await page.goto("/account/profile");
  await chooseAvatar(page);
  await page.getByRole("button", { name: "حفظ الصورة" }).click();
  await expect(page.locator("[data-profile-feedback]")).toContainText("وتظهر للآخرين خلال لحظات");

  await page.clock.fastForward("01:05");
  const feedback = page.locator("[data-profile-feedback]");
  await expect(feedback).toContainText("تأخر تجهيز الصورة.", { timeout: 10_000 });
  await expect(feedback).toHaveCount(1);
  // Still the member's own picture meanwhile.
  await expect(
    page.getByRole("region", { name: "الصورة الشخصية" }).locator("img[data-avatar-local]"),
  ).toBeVisible();

  await page.unroute(late);
  await expect(async () => {
    await feedback.getByRole("button", { name: "تحقق الآن" }).click();
    await expect(feedback).toHaveText("حُفظت الصورة.", { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(
    page.getByRole("region", { name: "الصورة الشخصية" }).locator('img[src*="/media-public/"]'),
  ).toBeVisible();
});

test("owner review 2 of m2: /account/profile shows one message at a time, never «لم تغيّر شيئاً بعد»", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  only360();
  await member(page, playwright, baseURL);
  await page.goto("/account/profile");
  const feedback = page.locator("[data-profile-feedback]");
  await expect(feedback).toHaveCount(0);

  await chooseAvatar(page);
  await page.getByRole("button", { name: "حفظ الصورة" }).click();
  await expect(feedback).toHaveCount(1);
  await expect(feedback).toContainText("حُفظت الصورة");

  // The name's save replaces it: still one message.
  await page.getByLabel("الاسم").fill("اسم برسالة واحدة");
  await page.getByRole("button", { name: "حفظ التغييرات" }).click();
  await expect(feedback).toHaveText("حُفظت التغييرات.");
  await expect(feedback).toHaveCount(1);
  await expect(page.getByText("لم تغيّر شيئاً بعد.")).toHaveCount(0);
  await expect(page.getByText("الصورة قيد التجهيز")).toHaveCount(0);
  await rtlAndAxe(page);
});

test("DEC104 «راسل البائع»: one item starts its conversation, several open the choice, an existing one opens", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const seller = await signUpThroughApi(
    playwright,
    baseURL,
    newEmail("contact-seller"),
    "بائع للمراسلة",
  );
  const word = uniqueWord();
  const lamp = await insertListing(seller, { title: `مصباح مكتب ${word}` });
  await member(page, playwright, baseURL);

  // One open item: the conversation on it, at once.
  await page.goto(`/profile/${seller}`);
  const button = page.getByRole("button", { name: /^راسل البائع/ });
  await expect(button).toBeEnabled();
  await rtlAndAxe(page);
  await button.click();
  await expect(page).toHaveURL(/\/messages\/[0-9a-f-]{36}$/);
  const onLamp = await sql<{ listing_id: string | null }>(
    "select listing_id::text as listing_id from public.conversation where id = $1",
    [page.url().split("/").at(-1) ?? ""],
  );
  expect(onLamp[0]?.listing_id).toBe(lamp);
  const first = page.url();

  // An existing conversation: the button is a link to it.
  await page.goto(`/profile/${seller}`);
  await page.getByRole("link", { name: "راسل البائع" }).click();
  await expect(page).toHaveURL(first);

  // A second conversation with the same seller: each conversation links to the others (DEC104).
  const desk = await insertListing(seller, { title: `مكتب خشبي ${word}` });
  await page.goto(`/listing/${desk}`);
  await page.getByRole("button", { name: /^تواصل بشأن/ }).click();
  await expect(page).toHaveURL(/\/messages\/[0-9a-f-]{36}$/);
  // Owner review of task wa (item 2): in the conversation's ⋮ menu.
  await page.locator("summary", { hasText: "خيارات المحادثة" }).click();
  await page.getByRole("link", { name: "محادثاتك الأخرى معه" }).click();
  await expect(page).toHaveURL(new RegExp(`/messages\\?other_id=${seller}$`));
  await expect(page.getByText("محادثاتك مع")).toBeVisible();
  await expect(page.getByRole("link", { name: /^افتح المحادثة مع/ })).toHaveCount(2);
  await rtlAndAxe(page);

  // A new profile with a listing and a wanted request: «عن أي إعلان أو طلب؟».
  const other = await signUpThroughApi(
    playwright,
    baseURL,
    newEmail("contact-other"),
    "عضو بعنصرين",
  );
  await insertListing(other, { title: `طاولة ${word}` });
  await insertWanted(other, { title: `مطلوب كرسي ${word}` });
  await page.goto(`/profile/${other}`);
  await page.getByRole("button", { name: "راسل البائع" }).click();
  const dialog = page.getByRole("dialog", { name: "عن أي إعلان أو طلب؟" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: new RegExp(`طاولة ${word}`) })).toBeVisible();
  await rtlAndAxe(page);
  await dialog.getByRole("button", { name: new RegExp(`مطلوب كرسي ${word}`) }).click();
  await expect(page).toHaveURL(/\/messages\/[0-9a-f-]{36}$/);
  const onWanted = await sql<{ wanted_id: string | null }>(
    "select wanted_id::text as wanted_id from public.conversation where id = $1",
    [page.url().split("/").at(-1) ?? ""],
  );
  expect(onWanted[0]?.wanted_id).not.toBeNull();
});

test("DEC104 «راسل البائع»: a guest signs in first, the owner and a blocked member see no button, nor a profile with nothing open", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const seller = await signUpThroughApi(
    playwright,
    baseURL,
    newEmail("contact-guest"),
    "بائع للزائر",
  );
  await insertListing(seller, { title: `دفتر للزائر ${uniqueWord()}` });
  const empty = await signUpThroughApi(
    playwright,
    baseURL,
    newEmail("contact-empty"),
    "عضو بلا عناصر",
  );

  // A guest: a link to the login page that comes back to the profile.
  await page.goto(`/profile/${seller}`);
  const link = page.getByRole("link", { name: "راسل البائع" });
  await expect(link).toHaveAttribute(
    "href",
    `/login?${new URLSearchParams({ next: `/profile/${seller}` }).toString()}`,
  );
  // Nothing open: no button.
  await page.goto(`/profile/${empty}`);
  await expect(page.locator("[data-profile-contact]")).toHaveCount(0);

  // The owner: no button.
  const ownerEmail = newEmail("contact-owner");
  const owner = await signUpThroughApi(playwright, baseURL, ownerEmail, "صاحب ملف");
  await insertListing(owner, { title: `قلم ${uniqueWord()}` });
  await logIn(page, ownerEmail);
  await page.goto(`/profile/${owner}`);
  await expect(page.locator("[data-profile-contact]")).toHaveCount(0);

  // A block in either direction: no button.
  await sql("insert into public.block (blocker_id, blocked_id) values ($1, $2)", [seller, owner]);
  await page.goto(`/profile/${seller}`);
  await expect(page.locator("[data-profile-contact]")).toHaveCount(0);
});
