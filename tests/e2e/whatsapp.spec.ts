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

test("DEC105 f the WhatsApp page in «حسابي» and a conversation with the button are right to left without WCAG 2.2 AA violations", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع واتساب");
  const buyer = await party(playwright, baseURL, "مشتري واتساب");
  await stubWhatsApp(page.context());
  // React recovers from a hydration error by rendering again, so the page still works: collect
  // them (a nested form once caused one, owner review of task wa).
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await logIn(page, seller.email);
  // Owner review of task wa (item 4): its own page, linked from «حسابي».
  await page.goto("/account");
  await page.getByRole("link", { name: "واتساب" }).click();
  await expect(page).toHaveURL(/\/account\/whatsapp$/);
  await expect(page.getByRole("heading", { level: 1, name: "واتساب" })).toBeVisible();
  // Before a number: the switch waits and says why.
  await expect(page.getByRole("switch", { name: "أظهر زر واتساب في محادثاتي" })).toBeDisabled();
  await expect(page.getByText("احفظ رقمك أولاً، ثم فعّل الزر.")).toBeVisible();
  await rtlAndAxe(page);
  await numberOn(page);
  await page.reload();
  await expect(page.getByRole("switch", { name: "أظهر زر واتساب في محادثاتي" })).toBeChecked();
  await expect(page.getByText("معاينة: هكذا يرى المشتري الزر")).toBeVisible();
  await rtlAndAxe(page);
  expect(pageErrors).toEqual([]);

  const buyerSide = await signedIn(browser, baseURL, buyer.email);
  const id = await conversation(buyerSide.page, seller, `مكتب واتساب ${uniqueWord()}`);
  await reply(page, id);
  await buyerSide.page.goto(`/messages/${id}`);
  const header = buyerSide.page.locator("header").filter({ hasText: "بائع واتساب" }).last();
  await expect(header.getByRole("button", { name: "تواصل عبر واتساب" })).toBeVisible();
  await expect(header.getByText("خيارات المحادثة")).toBeAttached();
  await rtlAndAxe(buyerSide.page);
  await buyerSide.context.close();
});

test("owner review of task wa items 1 and 3: on a phone the conversation head is one line, without the header search", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع رأس واتساب باسم طويل جداً للتجربة");
  const buyer = await party(playwright, baseURL, "مشتري رأس واتساب");
  await logIn(page, seller.email);
  await numberOn(page);
  const buyerSide = await signedIn(browser, baseURL, buyer.email);
  const id = await conversation(buyerSide.page, seller, `مكتب رأس ${uniqueWord()}`);
  const buyerPage = buyerSide.page;
  await buyerPage.goto(`/messages/${id}`);
  // Before the reply: the line under the name, small, and the context card stays.
  const sub = buyerPage.locator("[data-chat-sub]");
  await expect(sub).toHaveText("يظهر خيار واتساب بعد أن يرد البائع.");
  await expect(buyerPage.getByRole("searchbox", { name: "ابحث في السوق" })).toBeHidden();
  await reply(page, id);
  await buyerPage.reload();
  const head = buyerPage.locator("article header").first();
  const button = head.getByRole("button", { name: "تواصل عبر واتساب" });
  await expect(button).toBeVisible();
  const menu = head.locator("summary");
  const name = head.locator("h1");
  const boxes = await Promise.all(
    [head.getByRole("link", { name: "كل المحادثات" }), name, button, menu].map((item) =>
      item.boundingBox(),
    ),
  );
  // One line: every part shares the head's middle line.
  const middles = boxes.map((box) => (box === null ? -1 : box.y + box.height / 2));
  for (const middle of middles) expect(Math.abs(middle - (middles[0] ?? 0))).toBeLessThan(12);
  await expect(buyerPage.getByText("للسلامة:", { exact: false })).toBeVisible();
  await expect(buyerPage.getByRole("link", { name: "اعرض الإعلان" })).toBeVisible();
  await buyerSide.context.close();
});

test("DEC105 c d the seller saves the number, switches the button after the warning, and removes the number after a confirmation", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع يفعّل واتساب");
  await logIn(page, seller.email);
  await page.goto("/account/whatsapp");
  const card = page.getByRole("region", { name: "رقمك" });
  const country = card.getByLabel("الدولة");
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
  await card.getByLabel("رقم الجوال").fill("0112345678");
  await card.getByRole("button", { name: "حفظ الرقم" }).click();
  await expect(card.getByText("هذا ليس رقم جوال صالحاً لهذه الدولة.")).toBeVisible();
  await expect(card.getByLabel("رقم الجوال")).toBeFocused();

  // Arabic-Indic digits; the button stays off after the first save.
  await card.getByLabel("رقم الجوال").fill("٠٥٥١٢٣٤٥٦٧");
  await card.getByRole("button", { name: "حفظ الرقم" }).click();
  await expect(page.getByText("حُفظ رقم واتساب.")).toBeVisible();
  const toggle = page.getByRole("switch", { name: "أظهر زر واتساب في محادثاتي" });
  await expect(toggle).not.toBeChecked();
  await expect(page.locator("[data-whatsapp-state]")).toHaveText("مطفأ");

  // The warning: cancel leaves it off; confirm switches it on and saves at once (the switch stays
  // off until then, so a click, not check()).
  await toggle.click();
  const warning = page.getByRole("dialog", { name: "قبل تفعيل الزر" });
  await expect(warning).toContainText(
    "رقمك ينكشف لمن يضغط الزر، والحظر والبلاغات في الموقع لا تشمل واتساب.",
  );
  await warning.getByRole("button", { name: "إلغاء" }).click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await warning.getByRole("button", { name: "فعّل الزر" }).click();
  await expect(page.getByText("فُعّل زر واتساب.")).toBeVisible();
  await expect(toggle).toBeChecked();
  await expect(page.locator("[data-whatsapp-state]")).toHaveText("مفعّل");

  // Item 5: the saved number as it is typed in its country.
  await page.reload();
  await expect(card.getByLabel("رقم الجوال")).toHaveValue("0551234567");
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(page.getByText("أُطفئ زر واتساب.")).toBeVisible();
  await expect(toggle).not.toBeChecked();

  // Item 7: removal asks first; cancel keeps the number.
  await card.getByRole("button", { name: "احذف الرقم" }).click();
  const confirm = page.getByRole("dialog", { name: "حذف رقم واتساب؟" });
  await confirm.getByRole("button", { name: "إلغاء" }).click();
  await page.reload();
  await expect(card.getByLabel("رقم الجوال")).toHaveValue("0551234567");
  await card.getByRole("button", { name: "احذف الرقم" }).click();
  await confirm.getByRole("button", { name: "احذف الرقم" }).click();
  await expect(page.getByText("حُذف رقم واتساب.")).toBeVisible();
  await page.reload();
  await expect(card.getByLabel("رقم الجوال")).toHaveValue("");
  await expect(card.getByRole("button", { name: "احذف الرقم" })).toHaveCount(0);
  await expect(toggle).toBeDisabled();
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
  // Owner review of task wa (item 2): the block is in the ⋮ menu.
  await page.locator("summary", { hasText: "خيارات المحادثة" }).click();
  await page.getByRole("button", { name: "حظر هذا العضو" }).click();
  await page
    .getByRole("dialog", { name: "حظر هذا العضو؟" })
    .getByRole("button", { name: "احظر", exact: true })
    .click();
  await expect(page.getByText("حظرتَ هذا العضو", { exact: true })).toBeVisible();
  await buyerSide.page.reload();
  await expect(buyerSide.page.getByRole("button", { name: "تواصل عبر واتساب" })).toHaveCount(0);
  await expect(buyerSide.page.getByText("يظهر خيار واتساب بعد أن يرد البائع.")).toHaveCount(0);

  // The blocker unblocks from the same menu (Escape closes it first, focus back on ⋮).
  const summary = page.locator("summary", { hasText: "خيارات المحادثة" });
  await summary.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "رفع الحظر" })).toBeHidden();
  await expect(summary).toBeFocused();
  await summary.click();
  await page.getByRole("button", { name: "رفع الحظر" }).click();
  await page
    .getByRole("dialog", { name: "رفع الحظر عن هذا العضو؟" })
    .getByRole("button", { name: "ارفع الحظر" })
    .click();
  await expect(page.getByText("حظرتَ هذا العضو", { exact: true })).toHaveCount(0);
  await buyerSide.page.reload();
  await expect(buyerSide.page.getByRole("button", { name: "تواصل عبر واتساب" })).toBeVisible();
  await buyerSide.context.close();
});
