// Task 7.2 (plan/task-7.2.md, DEC110): member reports in the browser. FR43, UC15, API073, API074,
// DEC110 k (the button's places), l («احظر هذا العضو أيضاً»), m and n (the reasons). The layout and axe
// of the listing page, the open dialog and «بلاغاتي» at the three widths; the flows at 360. The
// rules (evidence, limits, visibility) are tested in integration (tests/integration/reports.test.ts).
import { expect, test, type Browser, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertListing, insertWanted, rtlAndAxe, sql, uniqueWord } from "./market-helpers.ts";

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
  const email = newEmail("rep");
  const id = await signUpThroughApi(playwright, baseURL, email, name);
  members.push(id);
  return { id, email };
}

test.afterAll(async () => {
  await sql(
    "delete from public.block where blocker_id = any($1::uuid[]) or blocked_id = any($1::uuid[])",
    [members],
  );
});

async function signedIn(browser: Browser, baseURL: string | undefined, email: string) {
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
  idempotency = false,
): Promise<{ status: number; data: { id: string; version: number } }> {
  return page.evaluate(
    async ({ url, payload, key }) => {
      const csrf = await fetch("/api/csrf");
      const token = ((await csrf.json()) as { data: { token: string } }).data.token;
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": token,
          ...(key ? { "idempotency-key": crypto.randomUUID() } : {}),
        },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { data: { id: string; version: number } };
      return { status: response.status, data: json.data };
    },
    { url: path, payload: body, key: idempotency },
  );
}

async function say(page: Page, id: string, body: string): Promise<void> {
  const sent = await apiFrom(page, `/api/conversations/${id}/messages`, {
    client_message_id: crypto.randomUUID(),
    body,
  });
  expect(sent.status).toBe(201);
}

/** The dialog of a report type, opened. */
function dialogOf(page: Page, title: string) {
  return page.getByRole("dialog", { name: title });
}

test("DEC110 k the listing page's «أبلغ», the open dialog and «بلاغاتي» are right to left without WCAG 2.2 AA violations", async ({
  page,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع بلاغات");
  const reporter = await party(playwright, baseURL, "مبلّغ تجريبي");
  const title = `دراجة بلاغ ${uniqueWord()}`;
  const listing = await insertListing(seller.id, { title, priceMinor: 30_000 });
  await logIn(page, reporter.email);
  await page.goto("/account/reports");
  await expect(page.getByRole("heading", { level: 1, name: "بلاغاتي" })).toBeVisible();
  await expect(page.getByText("لم تبلّغ عن شيء")).toBeVisible();
  // Owner review of 7.2 (item 6): the four filters stay on one row.
  const tops = await page
    .locator("nav li")
    .filter({ has: page.locator("a[href*='/account/reports']") })
    .evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
  expect(tops).toHaveLength(4);
  expect(new Set(tops).size).toBe(1);
  await rtlAndAxe(page);

  await page.goto(`/listing/${listing}`);
  const button = page.getByRole("button", { name: "أبلغ عن الإعلان" });
  await expect(button).toBeEnabled();
  await button.click();
  const dialog = dialogOf(page, "أبلغ عن الإعلان");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("بلاغك خاص")).toBeVisible();
  // DEC110 n: the listing's seven reasons.
  await expect(dialog.getByRole("radio")).toHaveCount(7);
  // Owner review of 7.2 (item 2): the footer is shown without scrolling.
  await expect(dialog.getByRole("button", { name: "أرسل البلاغ" })).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "إلغاء" })).toBeInViewport();
  await rtlAndAxe(page);
  // Nothing is sent before «أرسل البلاغ» (FR43): an empty choice is explained, by the reasons
  // (focused, owner review item 3) and by the footer.
  await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
  await expect(dialog.getByRole("radio").first()).toBeFocused();
  await expect(dialog.getByRole("group", { name: "ما المشكلة؟" })).toContainText("اختر سبباً.");
  await expect(dialog.locator("[data-report-foot-error]")).toHaveText("اختر سبباً.");
  await expect(dialog.getByRole("button", { name: "أرسل البلاغ" })).toBeInViewport();
  await rtlAndAxe(page);
  await dialog.getByRole("radio", { name: /احتيال أو نصب/ }).check();
  await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
  await expect(dialog.getByText("وصل بلاغك")).toBeVisible();
  await rtlAndAxe(page);
  await dialog.getByRole("link", { name: "بلاغاتي" }).click();
  await expect(page).toHaveURL(/\/account\/reports$/);
  const card = page.locator("[data-report-list] li").first();
  await expect(card).toContainText(`إعلان: ${title}`);
  await expect(card).toContainText("تم الاستلام");
  // Owner approval of 7.2: the status badge on its own line under the title.
  const titleBox = await card.getByText(`إعلان: ${title}`).boundingBox();
  const badgeBox = await card.getByText("تم الاستلام").boundingBox();
  expect(titleBox).not.toBeNull();
  expect(badgeBox).not.toBeNull();
  if (titleBox !== null && badgeBox !== null) {
    expect(badgeBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
  }
  await rtlAndAxe(page);
});

test("DEC110 k the owner sees no «أبلغ», a guest goes to the login page", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع بلا بلاغ");
  const listing = await insertListing(seller.id, { title: `مكتب ${uniqueWord()}` });
  const wanted = await insertWanted(seller.id, { title: `أبحث عن ${uniqueWord()}` });
  await page.goto(`/listing/${listing}`);
  await page.getByRole("link", { name: "أبلغ عن الإعلان" }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await logIn(page, seller.email);
  await page.goto(`/listing/${listing}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("[data-report-button]")).toHaveCount(0);
  await page.goto(`/wanted/${wanted}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("[data-report-button]")).toHaveCount(0);
  await page.goto(`/profile/${seller.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("[data-report-menu]")).toHaveCount(0);
});

test("UC15 «سبب آخر» needs details, Escape closes, a repeat says the report is followed", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const requester = await party(playwright, baseURL, "صاحب طلب");
  const reporter = await party(playwright, baseURL, "مبلّغ الطلب");
  const wanted = await insertWanted(requester.id, { title: `كتاب ${uniqueWord()}` });
  await logIn(page, reporter.email);
  await page.goto(`/wanted/${wanted}`);
  const button = page.getByRole("button", { name: "أبلغ عن الطلب" });
  await button.click();
  const dialog = dialogOf(page, "أبلغ عن الطلب");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await button.click();
  await dialog.getByRole("radio", { name: /سبب آخر/ }).check();
  await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
  await expect(dialog.locator("[data-report-foot-error]")).toHaveText(
    "اكتب ما حدث، 10 أحرف على الأقل.",
  );
  await expect(dialog.getByLabel("اكتب ما حدث", { exact: true })).toBeFocused();
  await dialog.getByLabel("اكتب ما حدث", { exact: true }).fill("قصير");
  await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
  await expect(dialog.locator("[data-report-foot-error]")).toHaveText("اكتب 10 أحرف على الأقل.");
  await dialog.getByLabel("اكتب ما حدث", { exact: true }).fill("الطلب ينشر روابط دعاية في الوصف");
  await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
  await expect(dialog.getByText("وصل بلاغك")).toBeVisible();
  await dialog.getByRole("button", { name: "إغلاق" }).click();
  await button.click();
  await dialog.getByRole("radio", { name: /مكرر أو مزعج/ }).check();
  await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
  await expect(dialog.getByText("سبق أن أبلغت عن هذا خلال 24 ساعة")).toBeVisible();
});

test("DEC110 k and l the conversation's ⋮, the message's ⋮ (44px) and «احظر هذا العضو أيضاً»", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع المحادثة");
  const buyer = await party(playwright, baseURL, "مشتري المحادثة");
  const listing = await insertListing(seller.id, { title: `هاتف ${uniqueWord()}` });
  await logIn(page, buyer.email);
  await page.goto("/");
  const started = await apiFrom(page, "/api/conversations", { listing_id: listing });
  const id = started.data.id;
  await say(page, id, "هل الهاتف متاح؟");
  const sellerSide = await signedIn(browser, baseURL, seller.email);
  await say(sellerSide.page, id, "نعم، أرسل المبلغ أولاً.");
  await sellerSide.context.close();

  await page.goto(`/messages/${id}`);
  // The message's ⋮: only on the other party's message, a 44px target.
  const messageMenus = page.locator("[data-report-menu='message']");
  await expect(messageMenus).toHaveCount(1);
  // The thread streams in (Suspense): measure once it is shown.
  await expect(messageMenus.locator("summary")).toBeVisible();
  const box = await messageMenus.locator("summary").boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await messageMenus.locator("summary").focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("button", { name: "أبلغ عن هذه الرسالة" });
  await expect(item).toBeVisible();
  // Owner review of 7.2 (item 7): the panel opens under the ⋮, never over the message's text.
  // Opening scrolls the thread (the panel into view): measure the text and the panel together,
  // in one frame, once the scroll has settled.
  const boxes = async () =>
    messageMenus.evaluate((menu) => {
      const bubble = menu.closest("li");
      const body = bubble?.querySelector("p:not(.visually-hidden)");
      const panel = menu.querySelector("summary + div");
      const text = body?.getBoundingClientRect();
      const open = panel?.getBoundingClientRect();
      return text === undefined || open === undefined
        ? null
        : { textBottom: text.bottom, panelTop: open.top, left: open.left, right: open.right };
    });
  let previous = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await boxes());
      const settled = now === previous;
      previous = now;
      return settled;
    })
    .toBe(true);
  const measured = await boxes();
  expect(measured).not.toBeNull();
  if (measured !== null) {
    expect(measured.panelTop).toBeGreaterThanOrEqual(measured.textBottom - 1);
    expect(measured.left).toBeGreaterThanOrEqual(0);
    expect(measured.right).toBeLessThanOrEqual(360);
  }
  await page.keyboard.press("Escape");

  // The conversation's ⋮: «أبلغ عن المحادثة» first.
  await page.locator("[data-conversation-menu] summary").click();
  const items = page.locator(
    "[data-conversation-menu] > div > button, [data-conversation-menu] > div > a",
  );
  await expect(items.first()).toHaveText("أبلغ عن المحادثة");
  await items.first().click();
  const dialog = dialogOf(page, "أبلغ عن المحادثة");
  await expect(dialog).toBeVisible();
  // DEC110 n: no «سعر مضلل» for a conversation.
  await expect(dialog.getByRole("radio")).toHaveCount(6);
  await dialog.getByRole("radio", { name: /احتيال أو نصب/ }).check();
  await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
  await expect(dialog.getByText("وصل بلاغك")).toBeVisible();
  await dialog.getByRole("button", { name: "احظر هذا العضو أيضاً" }).click();
  const block = page.getByRole("dialog", { name: "حظر هذا العضو؟" });
  await expect(block).toBeVisible();
  await block.getByRole("button", { name: "احظر" }).click();
  await expect(dialog.getByText("حظرته.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "احظر هذا العضو أيضاً" })).toHaveCount(0);
});

test("DEC110 k the profile's ⋮ next to «راسل البائع»", async ({ page, playwright, baseURL }) => {
  const seller = await party(playwright, baseURL, "عضو الملف");
  const reporter = await party(playwright, baseURL, "مبلّغ الملف");
  await insertListing(seller.id, { title: `كرسي ${uniqueWord()}` });
  await logIn(page, reporter.email);
  await page.goto(`/profile/${seller.id}`);
  const menu = page.locator("[data-report-menu='header']");
  await expect(menu).toBeVisible();
  // Owner review of 7.2 (item 1): «راسل البائع» keeps its size, the ⋮ on its row.
  const contact = await page
    .locator("[data-profile-contact]")
    .getByRole("button", { name: /^راسل البائع/ })
    .or(page.locator("a[data-profile-contact]"))
    .first()
    .boundingBox();
  const dots = await menu.locator("summary").boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(contact).not.toBeNull();
  expect(dots).not.toBeNull();
  if (contact !== null && dots !== null) {
    expect(contact.width).toBeLessThan(Math.max(320, width / 2));
    expect(Math.abs(contact.y + contact.height / 2 - (dots.y + dots.height / 2))).toBeLessThan(4);
  }
  await menu.locator("summary").click();
  // A layer over the page, with a shadow.
  await expect(menu.locator("summary + div")).not.toHaveCSS("box-shadow", "none");
  // On the screen at every width, its item whole.
  const open = await menu.locator("summary + div").boundingBox();
  expect(open).not.toBeNull();
  if (open !== null) {
    expect(open.x).toBeGreaterThanOrEqual(0);
    expect(open.x + open.width).toBeLessThanOrEqual(width);
  }
  await menu.getByRole("button", { name: "أبلغ عن هذا العضو" }).click();
  const dialog = dialogOf(page, "أبلغ عن هذا العضو");
  await expect(dialog).toBeVisible();
  // DEC110 n: a member has five reasons.
  await expect(dialog.getByRole("radio")).toHaveCount(5);
  await dialog.getByRole("radio", { name: /إساءة أو مضايقة/ }).check();
  await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
  await expect(dialog.getByText("وصل بلاغك")).toBeVisible();
  // No shared conversation: no block offer (DEC95, DEC110 l).
  await expect(dialog.getByRole("button", { name: "احظر هذا العضو أيضاً" })).toHaveCount(0);
});
