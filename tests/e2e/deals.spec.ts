// Task 6.1 (plan/task-6.1.md, DEC106): deals in the browser. FR66, BR30, BR35, DEC16, DEC33, DEC56,
// API066 to API070, deal.changed, and the owner's two additions (one line in the other
// conversations of a context a deal sold; a blocked conversation's card keeps «أكّد» and «ألغِ»
// only). The layout and axe of a conversation with a deal card and of «صفقاتي» at the three
// widths; the flows at 360. The rules and races are tested in integration
// (tests/integration/deals.test.ts).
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

const NO_PAYMENT = "الموقع لا يستقبل أي دفع. البيعة توثيق لما تم بينكما.";
const NEUTRAL = "لا يمكن إرسال رسائل أو عروض في هذه المحادثة.";

async function party(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<Party> {
  const email = newEmail("deal");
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
  body: Record<string, unknown> | null,
  method = "POST",
  idempotencyKey: string | null = null,
): Promise<{ status: number; data: { id: string } }> {
  return page.evaluate(
    async ({ url, payload, verb, key }) => {
      const csrf = await fetch("/api/csrf");
      const token = ((await csrf.json()) as { data: { token: string } }).data.token;
      const response = await fetch(url, {
        method: verb,
        headers: {
          "content-type": "application/json",
          "x-csrf-token": token,
          ...(key === null ? {} : { "idempotency-key": key }),
        },
        ...(payload === null ? {} : { body: JSON.stringify(payload) }),
      });
      const text = await response.text();
      const json = (text === "" ? {} : JSON.parse(text)) as { data: { id: string } };
      return { status: response.status, data: json.data };
    },
    { url: path, payload: body, verb: method, key: idempotencyKey },
  );
}

async function conversationOn(page: Page, listing: string): Promise<string> {
  const started = await apiFrom(page, "/api/conversations", { listing_id: listing });
  expect([200, 201]).toContain(started.status);
  return started.data.id;
}

async function dealFrom(page: Page, conversationId: string): Promise<string> {
  const created = await apiFrom(
    page,
    "/api/deals",
    { conversation_id: conversationId },
    "POST",
    crypto.randomUUID(),
  );
  expect(created.status).toBe(201);
  return created.data.id;
}

function dealCard(page: Page) {
  return page.locator("[data-deal-status]").last();
}

test("FR66 a conversation with a deal card and «صفقاتي» are right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع صفقات");
  const buyer = await party(playwright, baseURL, "مشتري صفقات");
  const listing = await insertListing(seller.id, {
    title: `مكتب صفقات ${uniqueWord()}`,
    priceMinor: 40_000,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  const sellerSide = await otherBrowser(browser, baseURL, seller.email);
  await dealFrom(sellerSide.page, id);
  await sellerSide.context.close();

  await page.goto(`/messages/${id}`);
  await expect(dealCard(page)).toContainText("بانتظار التأكيد");
  await expect(dealCard(page)).toContainText(NO_PAYMENT);
  await expect(page.getByRole("button", { name: "أكّد البيعة" })).toBeVisible();
  await rtlAndAxe(page);

  await page.goto("/account/deals");
  await expect(page.getByRole("heading", { level: 1, name: "صفقاتي" })).toBeVisible();
  await expect(page.locator("[data-deal-status]").first()).toContainText("تنتظر تأكيدك");
  await rtlAndAxe(page);
});

test("FR66 DEC33 the seller records in the dialog, the buyer confirms live, the listing is sold and the other conversation shows one line", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع تأكيد");
  const buyer = await party(playwright, baseURL, "مشتري تأكيد");
  const buyer2 = await party(playwright, baseURL, "مشتري آخر");
  const listing = await insertListing(seller.id, {
    title: `كرسي صفقات ${uniqueWord()}`,
    priceMinor: 50_000,
  });
  const buyerSide = await otherBrowser(browser, baseURL, buyer.email);
  const id = await conversationOn(buyerSide.page, listing);
  const otherSide = await otherBrowser(browser, baseURL, buyer2.email);
  const other = await conversationOn(otherSide.page, listing);
  try {
    await buyerSide.page.goto(`/messages/${id}`);
    await expect(buyerSide.page.locator('[data-realtime="live"]')).toBeVisible();

    await logIn(page, seller.email);
    await page.goto(`/messages/${id}`);
    // The buyer has no deal button; the seller has no offer button.
    await expect(buyerSide.page.getByRole("button", { name: "سجّل البيعة" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "أرسل عرض سعر" })).toHaveCount(0);
    await page.getByRole("button", { name: "سجّل البيعة" }).click();
    const dialog = page.getByRole("dialog", { name: "تسجيل البيعة" });
    await expect(dialog).toContainText("الموقع لا يستقبل أي دفع.");
    await dialog.getByRole("button", { name: "نعم، سجّل البيعة" }).click();
    await expect(dealCard(page)).toContainText("بانتظار تأكيد المشتري");
    // BR35: one deal on the context: the button goes.
    await expect(page.getByRole("button", { name: "سجّل البيعة" })).toHaveCount(0);

    // deal.changed and message.created reach the buyer without a reload.
    await expect(dealCard(buyerSide.page)).toContainText("بانتظار التأكيد");
    await buyerSide.page.getByRole("button", { name: "أكّد البيعة" }).click();
    const confirm = buyerSide.page.getByRole("dialog", { name: "تأكيد البيعة" });
    await confirm.getByRole("button", { name: "نعم، أكّد" }).click();
    await expect(dealCard(buyerSide.page)).toContainText("مؤكدة");
    await expect(dealCard(page)).toContainText("مؤكدة");
    expect(
      await sql<{ status: string }>(
        "select status::text as status from public.listing where id = $1",
        [listing],
      ),
    ).toEqual([{ status: "sold" }]);

    // The owner's addition 1: the other buyer's conversation shows one line and no buttons.
    await otherSide.page.goto(`/messages/${other}`);
    await expect(otherSide.page.getByText("بِيع هذا الإعلان.")).toBeVisible();
    await expect(otherSide.page.getByRole("button", { name: "أرسل عرض سعر" })).toHaveCount(0);
    await page.goto(`/messages/${other}`);
    await expect(page.getByText("بِيع هذا الإعلان.")).toBeVisible();
    await expect(page.getByRole("button", { name: "سجّل البيعة" })).toHaveCount(0);
  } finally {
    await buyerSide.context.close();
    await otherSide.context.close();
  }
});

test("BR30 DEC56 the owner's addition 2: a blocked conversation keeps the card's «أكّد» and «ألغِ» only, and a cancellation says who", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع محظور");
  const buyer = await party(playwright, baseURL, "مشتري حاظر");
  const listing = await insertListing(seller.id, {
    title: `خزانة صفقات ${uniqueWord()}`,
    priceMinor: 30_000,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  const sellerSide = await otherBrowser(browser, baseURL, seller.email);
  try {
    await dealFrom(sellerSide.page, id);
    const blocked = await apiFrom(page, `/api/blocks/${seller.id}`, null, "PUT");
    expect(blocked.status).toBe(204);

    await page.goto(`/messages/${id}`);
    await expect(page.getByText(NEUTRAL)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "رسالتك" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "أرسل عرض سعر" })).toHaveCount(0);
    await expect(dealCard(page).getByRole("button")).toHaveText(["أكّد البيعة", "ألغِ البيعة"]);

    await sellerSide.page.goto(`/messages/${id}`);
    await expect(sellerSide.page.getByRole("button", { name: "سجّل البيعة" })).toHaveCount(0);
    await expect(dealCard(sellerSide.page).getByRole("button")).toHaveText(["ألغِ البيعة"]);

    await page.getByRole("button", { name: "ألغِ البيعة" }).click();
    const dialog = page.getByRole("dialog", { name: "إلغاء البيعة" });
    await dialog.getByRole("button", { name: "نعم، ألغِ" }).click();
    await expect(dealCard(page)).toContainText("ألغاها المشتري.");
    await expect(dealCard(page).getByRole("button")).toHaveCount(0);
  } finally {
    await sellerSide.context.close();
  }
});

test("FR66 «صفقاتي» is empty for a new member and filters by status", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const member = await party(playwright, baseURL, "عضو بلا صفقات");
  await logIn(page, member.email);
  await page.goto("/account/deals");
  await expect(page.getByText("لا صفقات بعد")).toBeVisible();
  await page.getByRole("link", { name: "مؤكدة" }).click();
  await expect(page).toHaveURL(/status=completed/);
  await expect(page.getByText("لا صفقات بهذه الحالة.")).toBeVisible();
  await page.goto("/account/deals?cursor=bad");
  await expect(page.getByText("رابط الصفحة غير صالح. اعرض الصفقات من بدايتها.")).toBeVisible();
});

test("DEC107 a deal past its seven days shows «منتهية» in the conversation and under the «منتهية» filter only", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع منتهية");
  const buyer = await party(playwright, baseURL, "مشتري منتهية");
  const title = `ساعة منتهية ${uniqueWord()}`;
  const listing = await insertListing(seller.id, { title, priceMinor: 20_000 });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  const sellerSide = await otherBrowser(browser, baseURL, seller.email);
  const dealId = await dealFrom(sellerSide.page, id);
  await sellerSide.context.close();
  // Eight days back, still stored pending: DEC106 g makes it cancelled with timeout on read. The
  // deal's guard refuses this change, so the fixture turns triggers off in its own transaction.
  if (!/^[0-9a-f-]{36}$/.test(dealId)) throw new Error("unexpected deal id");
  await sql(
    `begin;
     set local session_replication_role = replica;
     update public.deal
        set created_at = created_at - interval '8 days',
            expires_at = created_at - interval '8 days' + interval '7 days',
            seller_confirmed_at = created_at - interval '8 days'
      where id = '${dealId}';
     commit;`,
  );

  await page.goto(`/messages/${id}`);
  await expect(dealCard(page)).toHaveAttribute("data-deal-status", "expired");
  await expect(dealCard(page)).toContainText("منتهية");
  await expect(dealCard(page)).toContainText("انتهت 7 أيام دون تأكيد.");
  await expect(dealCard(page)).not.toContainText("ملغاة");

  await page.goto("/account/deals");
  await page.getByRole("link", { name: "منتهية", exact: true }).click();
  await expect(page).toHaveURL(/status=expired/);
  const row = page.locator("[data-deal-status]").filter({ hasText: title });
  await expect(row).toHaveAttribute("data-deal-status", "expired");
  await expect(row).toContainText("منتهية");
  await page.getByRole("link", { name: "ملغاة", exact: true }).click();
  await expect(page).toHaveURL(/status=cancelled/);
  await expect(page.getByText("لا صفقات بهذه الحالة.")).toBeVisible();
});
