// Task 5.6 (plan/task-5.6.md, DEC94): meetup proposals in the browser. FR37 to FR39, BR10, BR14,
// DEC28, DEC44, DEC94 a (the place text's reminder) and k (the safety lines), API059, API060,
// meetup.changed. The layout and axe of a conversation with a meetup card at the three widths;
// the flows at 360. The rules are tested in integration (tests/integration/meetups.test.ts).
import { expect, test, type Browser, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertListing, rtlAndAxe, sql, uniqueWord } from "./market-helpers.ts";

function onlyAt(project: string): void {
  test.skip(test.info().project.name !== project, "the flow is the same at every width");
}

type Playwright = Parameters<typeof signUpThroughApi>[0];

interface Party {
  id: string;
  email: string;
}

const SAFETY_DIALOG =
  "التقيا في مكان عام ومزدحم وفي وقت مناسب. لا تكتب عنوان سكنك أو رقم غرفتك، ولا تشارك موقعك الدقيق. افحص الغرض قبل أي دفع، والدفع بينكما خارج الموقع.";
const SAFETY_CARD = "لقاء في مكان عام. لا تشارك عنوان سكنك، وافحص الغرض قبل الدفع.";

async function party(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<Party> {
  const email = newEmail("meet");
  return { id: await signUpThroughApi(playwright, baseURL, email, name), email };
}

async function otherBrowser(browser: Browser, baseURL: string | undefined, email: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await logIn(page, email);
  return { context, page };
}

/** A same-origin request from the signed-in page, with the CSRF token. */
async function apiFrom(
  page: Page,
  path: string,
  body: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<{ status: number; data: { id: string } }> {
  return page.evaluate(
    async ({ url, payload, key }) => {
      const csrf = await fetch("/api/csrf");
      const token = ((await csrf.json()) as { data: { token: string } }).data.token;
      const headers: Record<string, string> = {
        "content-type": "application/json",
        "x-csrf-token": token,
      };
      if (key !== undefined) headers["idempotency-key"] = key;
      const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
      const json = (await response.json()) as { data: { id: string } };
      return { status: response.status, data: json.data };
    },
    { url: path, payload: body, key: idempotencyKey },
  );
}

async function conversationOn(page: Page, listing: string): Promise<string> {
  const started = await apiFrom(page, "/api/conversations", { listing_id: listing });
  expect([200, 201]).toContain(started.status);
  return started.data.id;
}

function meetupCard(page: Page) {
  return page.locator("[data-meetup-status]").last();
}

/** A date two days ahead in Riyadh time (YYYY-MM-DD). */
function riyadhDateAhead(days: number): string {
  return new Date(Date.now() + days * 86_400_000 + 3 * 3_600_000).toISOString().slice(0, 10);
}

test("FR37 a conversation with a meetup card is right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع لقاء");
  const buyer = await party(playwright, baseURL, "مشتري لقاء");
  const listing = await insertListing(seller.id, {
    title: `حقيبة لقاء ${uniqueWord()}`,
    priceMinor: 9000,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  const sent = await apiFrom(
    page,
    `/api/conversations/${id}/meetups`,
    {
      place_text: "أمام مدخل المكتبة العامة",
      scheduled_at: new Date(Date.now() + 26 * 3_600_000).toISOString(),
      timezone: "Asia/Riyadh",
    },
    crypto.randomUUID(),
  );
  expect(sent.status).toBe(201);

  await page.goto(`/messages/${id}`);
  await expect(meetupCard(page)).toContainText("أمام مدخل المكتبة العامة");
  await expect(meetupCard(page)).toContainText(SAFETY_CARD);
  await expect(meetupCard(page)).toContainText("بتوقيت الرياض");
  await rtlAndAxe(page);
});

test("FR38 FR39 DEC94 a party proposes in the dialog, the other accepts live, then a cancellation", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع موعد");
  const buyer = await party(playwright, baseURL, "مشتري موعد");
  const listing = await insertListing(seller.id, {
    title: `مروحة لقاء ${uniqueWord()}`,
    priceMinor: 12_000,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);

  const other = await otherBrowser(browser, baseURL, seller.email);
  try {
    await other.page.goto(`/messages/${id}`);
    await expect(other.page.getByText("التحديث الفوري يعمل")).toBeVisible();

    await page.goto(`/messages/${id}`);
    await page.getByRole("button", { name: "اقترح لقاءً" }).click();
    const dialog = page.getByRole("dialog", { name: "اقتراح لقاء" });
    await expect(dialog).toContainText(SAFETY_DIALOG);
    // DEC94 a: «مكان آخر» with its reminder under the text field.
    await dialog.getByLabel("مكان آخر بالاتفاق").check();
    await expect(dialog.getByText("لا تكتب عنوان سكنك أو رقم غرفتك.")).toBeVisible();
    await dialog.getByLabel("المكان الذي تتفقان عليه").fill("ساحة المجمع التجاري");
    await dialog.getByLabel("التاريخ").fill(riyadhDateAhead(2));
    await dialog.getByLabel("الوقت").fill("16:30");
    await dialog.getByRole("button", { name: "أرسل الاقتراح" }).click();
    await expect(dialog).toBeHidden();
    await expect(meetupCard(page)).toContainText("ساحة المجمع التجاري");
    await expect(meetupCard(page)).toContainText("بانتظار الرد");

    // The seller's page shows the card without «تحديث», and accepts it.
    const card = meetupCard(other.page);
    await expect(card).toContainText("ساحة المجمع التجاري");
    await expect(card).toContainText("4:30");
    await card.getByRole("button", { name: "اقبل اللقاء" }).click();
    await expect(card).toContainText("مقبول");
    await expect(meetupCard(page)).toContainText("مقبول");

    // Either party cancels, after a confirmation; the other sees it.
    await meetupCard(page).getByRole("button", { name: "ألغِ اللقاء" }).click();
    const confirm = page.getByRole("dialog", { name: "إلغاء اللقاء" });
    await confirm.getByRole("button", { name: "نعم، ألغِ اللقاء" }).click();
    await expect(meetupCard(page)).toContainText("ملغى");
    await expect(meetupCard(page)).toContainText("ألغاه صاحب الاقتراح.");
    await expect(card).toContainText("ملغى");
  } finally {
    await other.context.close();
  }
});

test("BR10 DEC28 a suggested meeting point, and a time too soon is refused", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع نقطة");
  const buyer = await party(playwright, baseURL, "مشتري نقطة");
  const listing = await insertListing(seller.id, {
    title: `كرة لقاء ${uniqueWord()}`,
    priceMinor: 0,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  await page.goto(`/messages/${id}`);

  await page.getByRole("button", { name: "اقترح لقاءً" }).click();
  const dialog = page.getByRole("dialog", { name: "اقتراح لقاء" });
  await dialog.getByLabel("نقطة لقاء مقترحة").check();
  await dialog.getByLabel("نقطة اللقاء").selectOption({ index: 1 });
  const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  await dialog.getByLabel("التاريخ").fill(today);
  await dialog.getByLabel("الوقت").fill("00:00");
  await dialog.getByRole("button", { name: "أرسل الاقتراح" }).click();
  await expect(dialog.getByText("الموعد بعد 30 دقيقة على الأقل من الآن.")).toBeVisible();

  await dialog.getByLabel("التاريخ").fill(riyadhDateAhead(3));
  await dialog.getByLabel("الوقت").fill("10:00");
  await dialog.getByRole("button", { name: "أرسل الاقتراح" }).click();
  await expect(dialog).toBeHidden();
  await expect(meetupCard(page)).toContainText("نقطة لقاء تجريبية");
  // A free listing accepts meetups (BR08); the inbox says «اقتراح لقاء» without place or time.
  await page.goto("/messages");
  await expect(page.getByText("اقتراح لقاء", { exact: false }).first()).toBeVisible();
  const [row] = await sql<{ count: string }>(
    "select count(*)::text as count from public.meetup where conversation_id = $1",
    [id],
  );
  expect(row?.count).toBe("1");
});
