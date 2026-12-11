// Task 5.1 (plan/task-5.1.md): «تواصل», the inbox and the conversation page. FR29, FR30, FR32,
// DEC11, DEC89, API051 to API053, TC12. The layout and axe of /messages (empty and with a
// conversation) and /messages/{id} at the three widths; the flows at 360 only (the rules are
// tested in integration, as in tasks 4.2 to 4.7).
import { expect, test, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertListing, insertWanted, rtlAndAxe, uniqueWord } from "./market-helpers.ts";

const ONE_WIDTH = "mobile-360";

/** The app's own script files (Next.js chunks); inline scripts still run. */
const APP_SCRIPTS = /\/_next\/static\/chunks\/.+\.js(\?.*)?$/;

function only360(): void {
  test.skip(test.info().project.name !== ONE_WIDTH, "the flow is the same at every width");
}

type Playwright = Parameters<typeof signUpThroughApi>[0];

async function memberId(
  playwright: Playwright,
  baseURL: string | undefined,
  prefix: string,
  name?: string,
): Promise<string> {
  return signUpThroughApi(playwright, baseURL, newEmail(prefix), name);
}

/** A member signed in on the page. */
async function member(
  page: Page,
  playwright: Playwright,
  baseURL: string | undefined,
  name?: string,
): Promise<string> {
  const email = newEmail("conv");
  const id = await signUpThroughApi(playwright, baseURL, email, name);
  await logIn(page, email);
  return id;
}

/** Presses «تواصل» once React has hydrated (SubmitButton is disabled before, task 4.0). */
async function contact(page: Page, title: string): Promise<void> {
  const button = page.getByRole("button", { name: `تواصل بشأن: ${title}` });
  await expect(button).toBeEnabled();
  await button.click();
}

/** API051 from the signed-in page, with the CSRF token, as the contact button sends it. */
async function startThroughApi(page: Page, body: Record<string, string>): Promise<string> {
  const result = await page.evaluate(async (input) => {
    const csrf = await fetch("/api/csrf");
    const token = ((await csrf.json()) as { data: { token: string } }).data.token;
    const response = await fetch("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": token },
      body: JSON.stringify(input),
    });
    return { status: response.status, body: (await response.json()) as { data: { id: string } } };
  }, body);
  expect([200, 201]).toContain(result.status);
  return result.body.data.id;
}

const CONVERSATION_URL = /\/messages\/[0-9a-f-]{36}$/;

test("FR30 /messages and /messages/{id} are right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  playwright,
  baseURL,
}) => {
  const seller = await memberId(playwright, baseURL, "conv-seller", "بائع محادثة");
  await member(page, playwright, baseURL);

  await page.goto("/messages");
  await expect(page.getByRole("heading", { level: 1, name: "المحادثات" })).toBeVisible();
  await expect(page.getByText("لا محادثات بعد")).toBeVisible();
  await rtlAndAxe(page);

  const title = `دراجة محادثة ${uniqueWord()}`;
  const listing = await insertListing(seller, { title, priceMinor: 35000 });
  const id = await startThroughApi(page, { listing_id: listing });

  await page.goto("/messages");
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();
  await expect(page.getByText("المحادثات: 1")).toBeVisible();
  await expect(page.getByText("رسائل واردة غير مقروءة: 0")).toBeVisible();
  await rtlAndAxe(page);

  await page.goto(`/messages/${id}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "المحادثة مع بائع محادثة" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "بائع محادثة", exact: true })).toBeVisible();
  await expect(page.getByText("محادثة جديدة", { exact: true })).toBeVisible();
  await rtlAndAxe(page);
});

test("FR29 «تواصل» on a listing opens the conversation, and again the same one", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const seller = await memberId(playwright, baseURL, "conv-seller", "بائع التواصل");
  const title = `مكتب ${uniqueWord()}`;
  const listing = await insertListing(seller, { title, priceMinor: 12000 });

  // A guest gets the sign-in link that comes back to the listing.
  await page.goto(`/listing/${listing}`);
  await expect(
    page.getByRole("link", { name: `سجّل الدخول لتتواصل بشأن: ${title}` }),
  ).toHaveAttribute("href", `/login?next=%2Flisting%2F${listing}`);

  await member(page, playwright, baseURL);
  await page.goto(`/listing/${listing}`);
  await contact(page, title);
  await expect(page).toHaveURL(CONVERSATION_URL);
  const first = page.url();
  // Task 5.2: the inbox beside the conversation repeats the title and the name (hidden at 360).
  const article = page.getByRole("article");
  await expect(article.getByText(title)).toBeVisible();
  await expect(article.getByText("بائع التواصل")).toBeVisible();
  await expect(
    page.getByText(/الرسائل خاصة بينكما، والدفع والتسليم بينكما خارج الموقع/),
  ).toBeVisible();
  // DEC96: the conversation page's one safety line, and no meetup control.
  await expect(
    page.getByText("للسلامة: قابِل في مكان عام ولا تحوّل مبلغاً قبل أن ترى الغرض.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /لقاء/ })).toHaveCount(0);

  await page.goto("/messages");
  await page.getByRole("link", { name: new RegExp(title) }).click();
  await expect(page).toHaveURL(first);

  await page.goto(`/listing/${listing}`);
  await contact(page, title);
  await expect(page).toHaveURL(first);
});

test("BR29 «تواصل» on a wanted request makes its requester the buyer", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const requester = await memberId(playwright, baseURL, "conv-requester", "صاحب طلب");
  const title = `أبحث عن آلة حاسبة ${uniqueWord()}`;
  const wanted = await insertWanted(requester, { title, budgetMinor: 5000 });

  await member(page, playwright, baseURL);
  await page.goto(`/wanted/${wanted}`);
  await contact(page, title);
  await expect(page).toHaveURL(CONVERSATION_URL);
  await expect(page.getByRole("article").getByText("صاحب طلب")).toBeVisible();
  await expect(page.getByRole("link", { name: "اعرض الطلب" })).toBeVisible();

  await page.goto("/messages");
  await expect(page.getByText("أنت البائع")).toBeVisible();
});

test("DEC11 a sold listing's contact button is disabled with its reason as text", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const seller = await memberId(playwright, baseURL, "conv-seller");
  const title = `كرسي مباع ${uniqueWord()}`;
  const listing = await insertListing(seller, { title, status: "sold" });
  await member(page, playwright, baseURL);
  await page.goto(`/listing/${listing}`);
  await expect(page.getByRole("button", { name: "تواصل" })).toBeDisabled();
  await expect(page.getByText("بيع هذا الإعلان، فلا يمكن بدء محادثة جديدة عليه.")).toBeVisible();
});

test("TC12 a third party sees «المحادثة غير متاحة» and nothing of the conversation", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const seller = await memberId(playwright, baseURL, "conv-seller", "بائع سري");
  const title = `سماعة ${uniqueWord()}`;
  const listing = await insertListing(seller, { title });
  await member(page, playwright, baseURL);
  const id = await startThroughApi(page, { listing_id: listing });

  await page.context().clearCookies();
  await member(page, playwright, baseURL);
  await page.goto(`/messages/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "المحادثة غير متاحة" })).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
  await expect(page.getByText("بائع سري")).toHaveCount(0);
});

test("FR30 the inbox search works before the app's scripts load (a GET form)", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const seller = await memberId(playwright, baseURL, "conv-seller");
  const word = uniqueWord();
  await member(page, playwright, baseURL);
  await startThroughApi(page, {
    listing_id: await insertListing(seller, { title: `ميكروويف ${word}` }),
  });
  await startThroughApi(page, {
    listing_id: await insertListing(seller, { title: `ثلاجة ${uniqueWord()}` }),
  });

  await page.route(APP_SCRIPTS, (route) => route.abort());
  await page.goto("/messages");
  await page.getByLabel("ابحث في محادثاتك").fill(word);
  await page.getByLabel("ابحث في محادثاتك").press("Enter");
  await expect(page).toHaveURL(new RegExp(`/messages\\?q=${word}$`));
  await expect(page.getByRole("link", { name: new RegExp(`ميكروويف ${word}`) })).toBeVisible();
  await expect(page.getByRole("link", { name: /ثلاجة/ })).toHaveCount(0);
});
