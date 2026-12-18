// DEC105 (plan/task-wa.md): the seller's WhatsApp in the browser. API121 to API123, DEC105 b, c,
// d, f, g. The layout and axe of «حسابي» with the number and of a conversation with the button at
// the three widths; the flows at 360. wa.me is answered locally (never opened); the rules are
// tested in integration (tests/integration/whatsapp.test.ts).
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertListing, rtlAndAxe, sql, uniqueWord } from "./market-helpers.ts";

type Playwright = Parameters<typeof signUpThroughApi>[0];

interface Party {
  id: string;
  email: string;
}

const members: string[] = [];

function onlyAt(project: string): void {
  test.skip(test.info().project.name !== project, "the flow is the same at every width");
}

async function party(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<Party> {
  const email = newEmail("wa");
  const id = await signUpThroughApi(playwright, baseURL, email, name);
  members.push(id);
  return { id, email };
}

test.afterAll(async () => {
  await sql("delete from public.member_whatsapp where user_id = any($1::uuid[])", [members]);
});

/** wa.me never opens from a test: any request to it gets a local page. */
async function stubWhatsApp(context: BrowserContext): Promise<void> {
  await context.route("https://wa.me/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>wa</title>" }),
  );
}

async function signedIn(browser: Browser, baseURL: string | undefined, email: string) {
  const context = await browser.newContext({ baseURL });
  await stubWhatsApp(context);
  const page = await context.newPage();
  await logIn(page, email);
  return { context, page };
}

/** A same-origin POST from the signed-in page, with the CSRF token. */
async function apiFrom(
  page: Page,
  path: string,
  body: Record<string, unknown>,
  method = "POST",
): Promise<{ status: number; data: { id: string } }> {
  return page.evaluate(
    async ({ url, payload, verb }) => {
      const csrf = await fetch("/api/csrf");
      const token = ((await csrf.json()) as { data: { token: string } }).data.token;
      const response = await fetch(url, {
        method: verb,
        headers: { "content-type": "application/json", "x-csrf-token": token },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { data: { id: string } };
      return { status: response.status, data: json.data };
    },
    { url: path, payload: body, verb: method },
  );
}

/** The buyer's conversation on a new listing of the seller's, with the buyer's first message. */
async function conversation(buyer: Page, seller: Party, title: string): Promise<string> {
  const listing = await insertListing(seller.id, { title, priceMinor: 15_000 });
  const started = await apiFrom(buyer, "/api/conversations", { listing_id: listing });
  expect([200, 201]).toContain(started.status);
  const sent = await apiFrom(buyer, `/api/conversations/${started.data.id}/messages`, {
    client_message_id: crypto.randomUUID(),
    body: "هل الغرض متاح؟",
  });
  expect(sent.status).toBe(201);
  return started.data.id;
}

async function reply(seller: Page, id: string): Promise<void> {
  const sent = await apiFrom(seller, `/api/conversations/${id}/messages`, {
    client_message_id: crypto.randomUUID(),
    body: "نعم، متاح.",
  });
  expect(sent.status).toBe(201);
}

async function numberOn(page: Page): Promise<void> {
  const result = await apiFrom(
    page,
    "/api/me/whatsapp",
    { country: "SA", number: "0551234567", enabled: true, expected_version: 0 },
    "PUT",
  );
  expect(result.status).toBe(200);
}

test("DEC105 f «حسابي» with the number and its preview, and a conversation with the button, are right to left without WCAG 2.2 AA violations", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع واتساب");
  const buyer = await party(playwright, baseURL, "مشتري واتساب");
  await stubWhatsApp(page.context());
  await logIn(page, seller.email);
  await numberOn(page);
  await page.goto("/account/profile");
  const section = page.getByRole("region", { name: "واتساب" });
  await expect(section.getByText("معاينة: هكذا يرى المشتري الزر")).toBeVisible();
  await expect(section.getByText("الزر مفعّل.")).toBeVisible();
  await rtlAndAxe(page);

  const buyerSide = await signedIn(browser, baseURL, buyer.email);
  const id = await conversation(buyerSide.page, seller, `مكتب واتساب ${uniqueWord()}`);
  await reply(page, id);
  await buyerSide.page.goto(`/messages/${id}`);
  const header = buyerSide.page.locator("header").filter({ hasText: "بائع واتساب" }).last();
  await expect(header.getByRole("button", { name: "تواصل عبر واتساب" })).toBeVisible();
  await rtlAndAxe(buyerSide.page);
  await buyerSide.context.close();
});

test("DEC105 c d the seller switches the button on after the warning, and can remove the number", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع يفعّل واتساب");
  await logIn(page, seller.email);
  await page.goto("/account/profile");
  const section = page.getByRole("region", { name: "واتساب" });
  const country = section.getByLabel("الدولة");
  // DEC105 d: Saudi Arabia chosen, «الأكثر استخداماً» first.
  await expect(country).toHaveValue("SA");
  const groups = await country
    .locator("optgroup")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("label")));
  expect(groups).toEqual(["الأكثر استخداماً", "كل الدول"]);
  const common = await country
    .locator("optgroup")
    .first()
    .locator("option")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value));
  expect(common).toEqual([
    "SA",
    "EG",
    "YE",
    "SD",
    "JO",
    "SY",
    "PK",
    "IN",
    "AE",
    "KW",
    "BH",
    "QA",
    "OM",
  ]);

  // An invalid number: the error under its field, with the focus.
  await section.getByLabel("رقم الجوال").fill("0112345678");
  await section.getByRole("button", { name: "حفظ الرقم" }).click();
  await expect(section.getByText("هذا ليس رقم جوال صالحاً لهذه الدولة.")).toBeVisible();
  await expect(section.getByLabel("رقم الجوال")).toBeFocused();

  // The warning: cancel leaves the button off; confirm switches it on (the box stays unticked
  // until then, so a click, not check()).
  const toggle = section.getByLabel("أظهر زر واتساب للمشتري في محادثاتي");
  await toggle.click();
  const warning = page.getByRole("dialog", { name: "قبل تفعيل الزر" });
  await expect(warning).toContainText(
    "رقمك ينكشف لمن يضغط الزر، والحظر والبلاغات في الموقع لا تشمل واتساب.",
  );
  await warning.getByRole("button", { name: "إلغاء" }).click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await warning.getByRole("button", { name: "فعّل الزر" }).click();
  await expect(toggle).toBeChecked();

  await section.getByLabel("رقم الجوال").fill("٠٥٥١٢٣٤٥٦٧");
  await section.getByRole("button", { name: "حفظ الرقم" }).click();
  await expect(page.getByText("حُفظ رقم واتساب.")).toBeVisible();
  await expect(section.getByText("الزر مفعّل.")).toBeVisible();
  await page.reload();
  await expect(section.getByLabel("رقم الجوال")).toHaveValue("551234567");
  await expect(toggle).toBeChecked();

  await section.getByRole("button", { name: "احذف الرقم" }).click();
  await expect(page.getByText("حُذف رقم واتساب.")).toBeVisible();
  await page.reload();
  await expect(section.getByLabel("رقم الجوال")).toHaveValue("");
  await expect(section.getByRole("button", { name: "احذف الرقم" })).toHaveCount(0);
});

test("DEC105 b e g the buyer waits for the reply, then the button opens wa.me with the title; a block hides it", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع رابط واتساب");
  const buyer = await party(playwright, baseURL, "مشتري رابط واتساب");
  await logIn(page, seller.email);
  await numberOn(page);
  const title = `دراجة «سريعة» ${uniqueWord()}`;
  const buyerSide = await signedIn(browser, baseURL, buyer.email);
  const id = await conversation(buyerSide.page, seller, title);

  await buyerSide.page.goto(`/messages/${id}`);
  await expect(buyerSide.page.getByText("يظهر خيار واتساب بعد أن يرد البائع.")).toBeVisible();
  await expect(buyerSide.page.getByRole("button", { name: "تواصل عبر واتساب" })).toHaveCount(0);
  // The number is never in the page.
  expect(await buyerSide.page.content()).not.toContain("551234567");

  await reply(page, id);
  await buyerSide.page.reload();
  const button = buyerSide.page.getByRole("button", { name: "تواصل عبر واتساب" });
  await expect(button).toBeVisible();
  await expect(buyerSide.page.getByText("يظهر خيار واتساب بعد أن يرد البائع.")).toHaveCount(0);
  expect(await buyerSide.page.content()).not.toContain("551234567");
  // Keyboard: the button takes the focus and opens with Enter.
  await button.focus();
  const popup = buyerSide.page.waitForEvent("popup");
  await buyerSide.page.keyboard.press("Enter");
  const tab = await popup;
  await tab.waitForURL(/^https:\/\/wa\.me\//);
  const url = new URL(tab.url());
  expect(url.pathname).toBe("/966551234567");
  expect(url.searchParams.get("text")).toBe(`مرحباً، أتواصل معك بخصوص «${title}» من سوق الجامعة.`);
  await tab.close();

  // The seller's line, and the seller has no button.
  await page.goto(`/messages/${id}`);
  await expect(page.getByText("رقم واتساب الخاص بك ظاهر للمشتري في هذه المحادثة.")).toBeVisible();
  await expect(page.getByRole("button", { name: "تواصل عبر واتساب" })).toHaveCount(0);

  // DEC105 c: a block hides it for both.
  await page.getByRole("button", { name: "حظر هذا العضو" }).click();
  await page
    .getByRole("dialog", { name: "حظر هذا العضو؟" })
    .getByRole("button", { name: "احظر", exact: true })
    .click();
  await expect(page.getByText("حظرتَ هذا العضو", { exact: true })).toBeVisible();
  await buyerSide.page.reload();
  await expect(buyerSide.page.getByRole("button", { name: "تواصل عبر واتساب" })).toHaveCount(0);
  await expect(buyerSide.page.getByText("يظهر خيار واتساب بعد أن يرد البائع.")).toHaveCount(0);
  await buyerSide.context.close();
});
