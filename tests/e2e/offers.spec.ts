// Task 5.5 (plan/task-5.5.md, DEC93): price offers in the browser. FR33 to FR36, FR65, BR41,
// DEC93 g (the payment lines both parties see), TC14 and TC73 at the UI boundary, API057, API058,
// API113, offer.changed. The layout and axe of a conversation with an offer card and of «عروضي»
// at the three widths; the flows at 360. The rules and races are tested in integration
// (tests/integration/offers.test.ts).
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

const PAYMENT_CARD = "اتفاق مبدئي على السعر فقط. لا دفع عبر الموقع ولا حجز للغرض.";
const PAYMENT_DIALOG =
  "الموقع لا يستقبل أي دفع. العرض اتفاق على السعر فقط، والدفع والتسليم بينكما خارج الموقع.";
const PAYMENT_ACCEPT =
  "قبول العرض لا يحجز الغرض ولا يعني أن الدفع تم. الدفع والتسليم بينكما خارج الموقع.";

async function party(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<Party> {
  const email = newEmail("offer");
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

async function conversationOn(page: Page, listing: string): Promise<string> {
  const started = await apiFrom(page, "/api/conversations", { listing_id: listing });
  expect([200, 201]).toContain(started.status);
  return started.data.id;
}

function offerCard(page: Page) {
  return page.locator("[data-offer-status]").last();
}

test("FR34 a conversation with an offer card and «عروضي» are right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع عروض");
  const buyer = await party(playwright, baseURL, "مشتري عروض");
  const listing = await insertListing(seller.id, {
    title: `مكتب عروض ${uniqueWord()}`,
    priceMinor: 40_000,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  const sent = await apiFrom(page, `/api/conversations/${id}/offers`, {
    amount_minor: 35_000,
    client_message_id: crypto.randomUUID(),
  });
  expect(sent.status).toBe(201);

  await page.goto(`/messages/${id}`);
  await expect(offerCard(page)).toContainText("بانتظار الرد");
  await expect(offerCard(page)).toContainText(PAYMENT_CARD);
  await rtlAndAxe(page);

  await page.goto("/account/offers");
  await expect(page.getByRole("heading", { level: 1, name: "عروضي" })).toBeVisible();
  await expect(page.locator("[data-offer-status]").first()).toContainText("350 ريال");
  await rtlAndAxe(page);
});

test("FR33 FR35 DEC93 the buyer offers in the dialog, the seller accepts live, both see the payment lines", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع قبول");
  const buyer = await party(playwright, baseURL, "مشتري قبول");
  const listing = await insertListing(seller.id, {
    title: `كرسي عروض ${uniqueWord()}`,
    priceMinor: 50_000,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);

  const other = await otherBrowser(browser, baseURL, seller.email);
  try {
    await other.page.goto(`/messages/${id}`);
    await expect(other.page.locator('[data-realtime="live"]')).toBeVisible();

    await page.goto(`/messages/${id}`);
    await page.getByRole("button", { name: "أرسل عرض سعر" }).click();
    const dialog = page.getByRole("dialog", { name: "عرض سعر" });
    await expect(dialog).toContainText(PAYMENT_DIALOG);
    await expect(dialog).toContainText("500 ريال");
    // TC73 DEC98 at the UI boundary: the field refuses a separator, 0 is refused, Arabic-Indic
    // digits are accepted (DEC50). A fraction sent to the API is refused in offers.test.ts.
    const offerAmount = dialog.getByLabel("عرضك بالريال");
    await offerAmount.fill("12");
    await offerAmount.press(".");
    await offerAmount.pressSequentially("٫");
    await expect(offerAmount).toHaveValue("12");
    await dialog.getByLabel("عرضك بالريال").fill("0");
    await dialog.getByRole("button", { name: "أرسل العرض" }).click();
    await expect(dialog.getByText("أقل عرض 1 ريال.")).toBeVisible();
    await dialog.getByLabel("عرضك بالريال").fill("٤٥٠");
    await dialog.getByRole("button", { name: "أرسل العرض" }).click();
    await expect(dialog).toBeHidden();
    await expect(offerCard(page)).toContainText("450 ريال");
    await expect(offerCard(page)).toContainText("بانتظار الرد");
    // BR33: one pending offer, so the button is gone (owner, m2 item 6: no reason line).
    await expect(page.getByRole("button", { name: "أرسل عرض سعر" })).toHaveCount(0, {
      timeout: 15_000,
    });

    // The seller's page shows the card without «تحديث» (Realtime), and accepts it.
    const card = offerCard(other.page);
    await expect(card).toContainText("450 ريال");
    await expect(card).toContainText(PAYMENT_CARD);
    await card.getByRole("button", { name: "اقبل العرض" }).click();
    const confirm = other.page.getByRole("dialog", { name: "قبول عرض السعر" });
    await expect(confirm).toContainText(PAYMENT_ACCEPT);
    await confirm.getByRole("button", { name: "نعم، اقبل العرض" }).click();
    await expect(card).toContainText("مقبول");

    // offer.changed reaches the buyer.
    await expect(offerCard(page)).toContainText("مقبول");
    // FR36: the listing is still active (nothing reserved).
    const [row] = await sql<{ status: string }>(
      "select status::text as status from public.listing where id = $1",
      [listing],
    );
    expect(row?.status).toBe("active");
  } finally {
    await other.context.close();
  }
});

test("FR65 BR41 the buyer withdraws; a price change cancels a pending offer with its reason", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع سحب");
  const buyer = await party(playwright, baseURL, "مشتري سحب");
  const listing = await insertListing(seller.id, {
    title: `مصباح عروض ${uniqueWord()}`,
    priceMinor: 20_000,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  await page.goto(`/messages/${id}`);

  await page.getByRole("button", { name: "أرسل عرض سعر" }).click();
  const dialog = page.getByRole("dialog", { name: "عرض سعر" });
  await dialog.getByLabel("عرضك بالريال").fill("150");
  await dialog.getByRole("button", { name: "أرسل العرض" }).click();
  await expect(offerCard(page)).toContainText("بانتظار الرد");
  await offerCard(page).getByRole("button", { name: "اسحب العرض" }).click();
  await expect(offerCard(page)).toContainText("مسحوب");

  await page.getByRole("button", { name: "أرسل عرض سعر" }).click();
  await dialog.getByLabel("عرضك بالريال").fill("160");
  await dialog.getByRole("button", { name: "أرسل العرض" }).click();
  await expect(offerCard(page)).toContainText("بانتظار الرد");
  // The seller changes the price (as API035 would): BR41 cancels the pending offer.
  await sql("update public.listing set price_minor = 19000, version = version + 1 where id = $1", [
    listing,
  ]);
  await expect(offerCard(page)).toContainText("ملغى");
  await expect(offerCard(page)).toContainText("أُلغي لأن السعر أو الميزانية تغيّرت.");
});

test("FR33 owner m2 item 6: a free listing shows no offer button and no reason line", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع مجاني");
  const buyer = await party(playwright, baseURL, "مشتري مجاني");
  const listing = await insertListing(seller.id, {
    title: `كتاب مجاني ${uniqueWord()}`,
    priceMinor: 0,
  });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  await page.goto(`/messages/${id}`);
  await expect(page.getByRole("textbox", { name: "رسالتك" })).toBeVisible();
  await expect(page.getByRole("button", { name: "أرسل عرض سعر" })).toHaveCount(0);
  await expect(page.getByText("هذا مجاني، فلا عروض سعر عليه.")).toHaveCount(0);
});

test("API113 «عروضي» has the sent and received tabs and a status filter", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع قائمة");
  const buyer = await party(playwright, baseURL, "مشتري قائمة");
  const title = `طاولة عروض ${uniqueWord()}`;
  const listing = await insertListing(seller.id, { title, priceMinor: 30_000 });
  await logIn(page, buyer.email);
  const id = await conversationOn(page, listing);
  expect(
    (
      await apiFrom(page, `/api/conversations/${id}/offers`, {
        amount_minor: 25_000,
        client_message_id: crypto.randomUUID(),
      })
    ).status,
  ).toBe(201);

  await page.goto("/account");
  await page.getByRole("link", { name: "عروضي" }).click();
  await expect(page.locator("[data-offer-status]").first()).toContainText(title);
  await page.getByRole("link", { name: "المستلمة" }).click();
  await expect(page.getByText("لم تصلك عروض سعر بعد")).toBeVisible();
  await page.getByRole("link", { name: "المرسلة" }).click();
  await page.getByRole("link", { name: "مقبول" }).click();
  await expect(page.getByText("لا عروض بهذه الحالة.")).toBeVisible();
  await page.getByRole("link", { name: "كل الحالات" }).click();
  await page.getByRole("link", { name: `افتح المحادثة بشأن: ${title}` }).click();
  await expect(page).toHaveURL(new RegExp(`/messages/${id}$`));
});
