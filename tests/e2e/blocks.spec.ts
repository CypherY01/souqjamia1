// Task 5.7 (plan/task-5.7.md, DEC95): blocks in the browser. FR44, FR63, BR30, UC16, API062,
// API063, API064, DEC95 a to c. The layout and axe of a blocked conversation and of
// «المحظورون» at the three widths; the flow at 360. The rules are tested in integration
// (tests/integration/blocks.test.ts).
import { expect, test, type Browser, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertListing, rtlAndAxe, uniqueWord } from "./market-helpers.ts";

function onlyAt(project: string): void {
  test.skip(test.info().project.name !== project, "the flow is the same at every width");
}

type Playwright = Parameters<typeof signUpThroughApi>[0];

interface Party {
  id: string;
  email: string;
}

const NEUTRAL = "لا يمكن إرسال رسائل أو عروض في هذه المحادثة.";

async function party(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<Party> {
  const email = newEmail("block");
  return { id: await signUpThroughApi(playwright, baseURL, email, name), email };
}

async function otherBrowser(browser: Browser, baseURL: string | undefined, email: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await logIn(page, email);
  return { context, page };
}

/** A same-origin POST from the signed-in page, with the CSRF token. */
async function apiFrom(
  page: Page,
  path: string,
  body: Record<string, unknown>,
): Promise<{ status: number; data: { id: string } }> {
  return page.evaluate(
    async ({ url, payload }) => {
      const csrf = await fetch("/api/csrf");
      const token = ((await csrf.json()) as { data: { token: string } }).data.token;
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": token },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { data: { id: string } };
      return { status: response.status, data: json.data };
    },
    { url: path, payload: body },
  );
}

/** The buyer's conversation on a new listing of the seller's, with one message. */
async function conversation(page: Page, seller: Party): Promise<string> {
  const listing = await insertListing(seller.id, {
    title: `مكتب حظر ${uniqueWord()}`,
    priceMinor: 12_000,
  });
  const started = await apiFrom(page, "/api/conversations", { listing_id: listing });
  expect([200, 201]).toContain(started.status);
  const id = started.data.id;
  const sent = await apiFrom(page, `/api/conversations/${id}/messages`, {
    client_message_id: crypto.randomUUID(),
    body: "هل المكتب متاح؟",
  });
  expect(sent.status).toBe(201);
  return id;
}

/** Owner review of task wa (item 2): the block is in the conversation's ⋮ menu. */
async function openMenu(page: Page): Promise<void> {
  await page.locator("summary", { hasText: "خيارات المحادثة" }).click();
}

async function blockFrom(page: Page): Promise<void> {
  await openMenu(page);
  await page.getByRole("button", { name: "حظر هذا العضو" }).click();
  const dialog = page.getByRole("dialog", { name: "حظر هذا العضو؟" });
  await expect(dialog).toContainText("الصفقة المعلّقة بينكما لا تُلغى.");
  await dialog.getByRole("button", { name: "احظر", exact: true }).click();
  await expect(page.getByText("حظرتَ هذا العضو", { exact: true })).toBeVisible();
}

test("FR44 a blocked conversation and «المحظورون» are right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع حظر");
  const buyer = await party(playwright, baseURL, "مشتري محظور");
  const buyerSide = await otherBrowser(browser, baseURL, buyer.email);
  const id = await conversation(buyerSide.page, seller);
  await buyerSide.context.close();

  await logIn(page, seller.email);
  await page.goto(`/messages/${id}`);
  await blockFrom(page);
  await expect(page.getByText(NEUTRAL)).toBeVisible();
  // The history stays (the side inbox shows the same text as its preview: the thread's is last).
  await expect(page.getByText("هل المكتب متاح؟").last()).toBeVisible();
  await rtlAndAxe(page);

  await page.goto("/account/blocks");
  await expect(page.getByRole("heading", { level: 1, name: "المحظورون" })).toBeVisible();
  await expect(page.getByText("مشتري محظور")).toBeVisible();
  await rtlAndAxe(page);
});

test("FR63 TC49 DEC95 the blocked member sees the neutral line only, then the blocker unblocks from the list", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع يحظر");
  const buyer = await party(playwright, baseURL, "مشتري يُحظر");
  const buyerSide = await otherBrowser(browser, baseURL, buyer.email);
  const id = await conversation(buyerSide.page, seller);
  const another = await insertListing(seller.id, {
    title: `كرسي حظر ${uniqueWord()}`,
    priceMinor: 8_000,
  });

  await logIn(page, seller.email);
  await page.goto(`/messages/${id}`);
  await blockFrom(page);

  // DEC95 b: the blocked member sees the same neutral line, never who blocked whom.
  await buyerSide.page.goto(`/messages/${id}`);
  await expect(buyerSide.page.getByText(NEUTRAL)).toBeVisible();
  // Owner review 2 of m2 (item 3): no box and no disabled «أرسل», only the one line, for both.
  for (const side of [page, buyerSide.page]) {
    await expect(side.getByRole("textbox", { name: "رسالتك" })).toHaveCount(0);
    await expect(side.getByRole("button", { name: "أرسل", exact: true })).toHaveCount(0);
    await expect(side.getByLabel(/^أضف صوراً/)).toHaveCount(0);
    await expect(side.getByText(NEUTRAL)).toHaveCount(1);
  }
  await expect(buyerSide.page.getByText("حظرتَ هذا العضو", { exact: true })).toHaveCount(0);
  await expect(buyerSide.page.getByRole("button", { name: "رفع الحظر" })).toHaveCount(0);
  // DEC95 c: a new conversation with the seller is disabled, without saying why.
  await buyerSide.page.goto(`/listing/${another}`);
  await expect(buyerSide.page.getByText("لا يمكنك بدء محادثة مع هذا العضو.")).toBeVisible();

  await page.goto("/account/blocks");
  await page.getByRole("button", { name: "رفع الحظر" }).click();
  const dialog = page.getByRole("dialog", { name: "رفع الحظر عن هذا العضو؟" });
  await expect(dialog).toContainText("رفع الحظر لا يعيد العروض التي أُلغيت.");
  await dialog.getByRole("button", { name: "ارفع الحظر" }).click();
  await expect(page.getByText("رُفع الحظر.")).toBeVisible();
  await expect(page.getByText("لم تحظر أحداً.")).toBeVisible();

  await buyerSide.page.goto(`/messages/${id}`);
  await expect(buyerSide.page.getByText(NEUTRAL)).toHaveCount(0);
  await openMenu(buyerSide.page);
  await expect(buyerSide.page.getByRole("button", { name: "حظر هذا العضو" })).toBeVisible();
  await buyerSide.context.close();
});
