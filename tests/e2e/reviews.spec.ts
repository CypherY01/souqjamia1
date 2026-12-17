// Task 6.2 (plan/task-6.2.md, DEC108): reviews in the browser. FR14, FR47, BR18, API019, API068,
// API071, TC19, TC80. The deal page with the form, the profile's reviews tab with its three author
// states, at the three widths with axe; the flow at 360: «قيّم البيعة» from the conversation's
// card, the review waiting for the other party (DEC108 a), then shown to both and on the profile.
// The rules and races are tested in integration (tests/integration/reviews.test.ts).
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

async function party(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<Party> {
  const email = newEmail("review");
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
  idempotencyKey: string | null = null,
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
          ...(key === null ? {} : { "idempotency-key": key }),
        },
        body: JSON.stringify(payload),
      });
      const text = await response.text();
      const json = (text === "" ? {} : JSON.parse(text)) as {
        data: { id: string; version: number };
      };
      return { status: response.status, data: json.data };
    },
    { url: path, payload: body, key: idempotencyKey },
  );
}

/**
 * A completed deal between the two, through the real API: the buyer opens the conversation, the
 * seller records the deal, the buyer confirms. Returns the conversation and the deal.
 */
async function completedDeal(
  browser: Browser,
  baseURL: string | undefined,
  seller: Party,
  buyer: Party,
): Promise<{ conversation: string; deal: string }> {
  const listing = await insertListing(seller.id, {
    title: `مكتب تقييمات ${uniqueWord()}`,
    priceMinor: 30_000,
  });
  const buyerSide = await otherBrowser(browser, baseURL, buyer.email);
  const sellerSide = await otherBrowser(browser, baseURL, seller.email);
  try {
    const started = await apiFrom(buyerSide.page, "/api/conversations", { listing_id: listing });
    expect([200, 201]).toContain(started.status);
    const created = await apiFrom(
      sellerSide.page,
      "/api/deals",
      { conversation_id: started.data.id },
      crypto.randomUUID(),
    );
    expect(created.status).toBe(201);
    const confirmed = await apiFrom(buyerSide.page, `/api/deals/${created.data.id}/confirm`, {
      expected_version: created.data.version,
    });
    expect(confirmed.status).toBe(200);
    return { conversation: started.data.id, deal: created.data.id };
  } finally {
    await buyerSide.context.close();
    await sellerSide.context.close();
  }
}

async function reviewFrom(
  browser: Browser,
  baseURL: string | undefined,
  author: Party,
  deal: string,
  rating: number,
  comment: string | null,
): Promise<void> {
  const side = await otherBrowser(browser, baseURL, author.email);
  try {
    const result = await apiFrom(
      side.page,
      `/api/deals/${deal}/reviews`,
      { rating, comment },
      crypto.randomUUID(),
    );
    expect(result.status).toBe(201);
  } finally {
    await side.context.close();
  }
}

test("FR47 the deal page with the review form and the profile's reviews are right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع تقييمات");
  const buyer = await party(playwright, baseURL, "مشتري تقييمات");
  const formerName = `كاتب سابق ${uniqueWord()}`;
  const former = await party(playwright, baseURL, formerName);
  const { deal } = await completedDeal(browser, baseURL, seller, buyer);
  const second = await completedDeal(browser, baseURL, seller, former);
  await reviewFrom(browser, baseURL, former, second.deal, 3, "تعليق من حساب حُذف لاحقاً");
  await reviewFrom(browser, baseURL, seller, second.deal, 5, null);
  // DEC108 d: the author's account is deleted afterwards («عضو سابق», still counted).
  await sql("update public.account_control set deletion_requested_at = now() where user_id = $1", [
    former.id,
  ]);
  await sql("update public.profile set deleted_at = now() where id = $1", [former.id]);

  await logIn(page, buyer.email);
  await page.goto(`/account/deals/${deal}`);
  await expect(page.getByRole("heading", { level: 1, name: "البيعة" })).toBeVisible();
  await expect(page.getByRole("group", { name: "كم نجمة تعطي الطرف الآخر؟" })).toBeVisible();
  await expect(
    page.getByText("لا يمكن تعديل التقييم ولا حذفه بعد إرساله.", { exact: false }),
  ).toBeVisible();
  await rtlAndAxe(page);

  await page.goto(`/profile/${seller.id}?tab=reviews`);
  const item = page.locator("[data-review-author='deleted']");
  await expect(item).toContainText("عضو سابق");
  await expect(item).not.toContainText(formerName);
  await expect(item).toContainText("كبائع");
  await expect(item).toContainText("3 من 5");
  await expect(item.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("main").locator("header").getByText("3.0 من 5")).toBeVisible();
  await rtlAndAxe(page);
});

test("TC19 DEC108 a the buyer reviews from the card; the seller sees it arrived, reviews, and both show on the profiles", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع تقييم كامل");
  const buyer = await party(playwright, baseURL, "مشتري تقييم كامل");
  const { conversation, deal } = await completedDeal(browser, baseURL, seller, buyer);
  const comment = `سلعة ممتازة ${uniqueWord()}`;

  await logIn(page, buyer.email);
  await page.goto(`/messages/${conversation}`);
  await page.getByRole("link", { name: "قيّم البيعة" }).click();
  await expect(page).toHaveURL(new RegExp(`/account/deals/${deal}$`));
  // Owner review of 6.2: the other party's name links to their profile (item 2); both times
  // are labeled (item 1); before the other party reviews, the form says when it shows (item 4).
  const card = page.locator("[data-deal-status]");
  await expect(card.getByRole("link", { name: "بائع تقييم كامل" })).toHaveAttribute(
    "href",
    `/profile/${seller.id}`,
  );
  await expect(card).toContainText("سُجّلت في");
  await expect(card).toContainText("تأكدت في");
  await expect(page.getByText("ويظهر بعد أن يقيّم الطرف الآخر", { exact: false })).toBeVisible();
  await page.getByText("4 من 5: جيد جداً").click();
  await page.getByLabel("تعليق").fill(comment);
  await page.getByRole("button", { name: "أرسل التقييم" }).click();
  const mine = page.locator("[data-my-review]");
  await expect(mine).toContainText(comment);
  await expect(mine.locator("[data-review-shown='false']")).toContainText(
    "يظهر بعد تقييم الطرف الآخر",
  );
  // Not on the seller's profile yet.
  await page.goto(`/profile/${seller.id}?tab=reviews`);
  await expect(page.getByText(comment)).toHaveCount(0);

  const sellerSide = await otherBrowser(browser, baseURL, seller.email);
  try {
    await sellerSide.page.goto(`/account/deals/${deal}`);
    const received = sellerSide.page.locator("[data-received-review]");
    await expect(received).toContainText("وصلك تقييم من الطرف الآخر");
    await expect(received).not.toContainText(comment);
    // Owner review of 6.2 (item 4): the buyer reviewed, so the seller's review shows at once.
    await expect(
      sellerSide.page.getByText("ويظهر تقييمك فوراً، لأن الطرف الآخر قيّمك.", { exact: false }),
    ).toBeVisible();
    await sellerSide.page.getByText("5 من 5: ممتاز").click();
    await sellerSide.page.getByRole("button", { name: "أرسل التقييم" }).click();
    await expect(sellerSide.page.locator("[data-received-review]")).toContainText(comment);
    await expect(sellerSide.page.locator("[data-my-review]")).toContainText(
      "ظاهر في ملف الطرف الآخر",
    );
  } finally {
    await sellerSide.context.close();
  }

  await page.goto(`/profile/${seller.id}?tab=reviews`);
  const shown = page.locator("[data-review-author='visible']");
  await expect(shown).toContainText(comment);
  await expect(shown).toContainText("كبائع");
  await expect(shown.getByRole("link", { name: "مشتري تقييم كامل" })).toBeVisible();
  await page.goto("/account/deals");
  const row = page.locator("[data-deal-status]").first();
  await expect(row).toContainText("قيّمتَ هذه البيعة");
  await expect(row).toContainText("سُجّلت في");
  await expect(row).toContainText("تأكدت في");
});

test("API068 a third party opening a deal's page sees «البيعة غير متاحة»", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع طرف ثالث");
  const buyer = await party(playwright, baseURL, "مشتري طرف ثالث");
  const other = await party(playwright, baseURL, "طرف ثالث");
  const { deal } = await completedDeal(browser, baseURL, seller, buyer);
  await logIn(page, other.email);
  await page.goto(`/account/deals/${deal}`);
  await expect(page.getByRole("heading", { level: 1, name: "البيعة غير متاحة" })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
});

test("owner review of 6.2 item 2: a hidden other party's name on the deal page has no link", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع موقوف لاحقاً");
  const buyer = await party(playwright, baseURL, "مشتري بيعة مخفية");
  const { deal } = await completedDeal(browser, baseURL, seller, buyer);
  await sql("update public.account_control set status = 'banned' where user_id = $1", [seller.id]);
  await logIn(page, buyer.email);
  await page.goto(`/account/deals/${deal}`);
  const card = page.locator("[data-deal-status]");
  await expect(card).toContainText("بائع موقوف لاحقاً");
  await expect(card.getByRole("link", { name: "بائع موقوف لاحقاً" })).toHaveCount(0);
});
