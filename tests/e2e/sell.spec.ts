// Task 4.2 (plan/task-4.2.md): the publication wizard (/sell) with real uploads to the local
// Storage, the real API034 and the worker of playwright.config.ts. FR16 to FR22, FR60, TC07,
// TC09, TC24, TC33, TC64, TC68, TC82, section 6.3. DEC96: four steps, no meeting place.
// Task m1: DEC97 (a listing without images and its placeholder), DEC98 (whole riyals), DEC99 (the
// draft restored silently, no "shared device"), DEC100 («انشر مثله») and item د («مجاني»).
// Item 1 of the owner's decisions: the layout and axe of every step at the three widths; the
// functional flows at 360 only (the rules themselves are tested in integration).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { assertLocalUrl, readLocalStack } from "../../scripts/local-supabase.ts";
import { png } from "../fixtures/images/index.ts";
import { logIn, newEmail, openAccountMenu, signUpThroughApi, WCAG_22_AA } from "./auth-helpers.ts";
import { brokenImages, insertListing } from "./market-helpers.ts";

const DRAFT_KEY = "souq.sell-draft";
const ONE_WIDTH = "mobile-360";

async function sql<T extends object>(text: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: assertLocalUrl(readLocalStack().dbUrl) });
  await client.connect();
  try {
    return (await client.query<T>(text, params)).rows;
  } finally {
    await client.end();
  }
}

async function listingsOf(userId: string): Promise<number> {
  const rows = await sql<{ count: string }>(
    "select count(*)::text as count from public.listing where seller_id = $1",
    [userId],
  );
  return Number(rows[0]?.count ?? "0");
}

async function rtlAndAxe(page: Page): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  const results = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  expect(
    results.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
  ).toEqual([]);
}

/** A new member, logged in, on /sell once React has hydrated the wizard (task 4.0). */
async function openWizard(
  page: Page,
  playwright: Parameters<typeof signUpThroughApi>[0],
  baseURL: string | undefined,
  prefix: string,
): Promise<{ email: string; userId: string }> {
  const email = newEmail(prefix);
  const userId = await signUpThroughApi(playwright, baseURL, email);
  await logIn(page, email);
  await page.goto("/sell");
  await expectStep(page, "الصور");
  return { email, userId };
}

async function expectStep(page: Page, title: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();
  // DEC99: no "shared device" choice and no restore message, ever.
  await expect(page.getByText(/جهاز مشترك|استعدنا ما كتبته/)).toHaveCount(0);
}

async function addImage(page: Page, name = "مكتب.png"): Promise<void> {
  const input = page.getByLabel("اختر صورة");
  await expect(input).toBeEnabled();
  await input.setInputFiles({ name, mimeType: "image/png", buffer: await png(400, 300) });
  const item = page.getByRole("listitem").filter({ hasText: name });
  await expect(item.getByText("جاهزة", { exact: true })).toBeVisible({ timeout: 30_000 });
}

async function next(page: Page): Promise<void> {
  await page.getByRole("button", { name: "التالي" }).click();
}

async function fillDetails(page: Page, title = "مكتب دراسة خشبي"): Promise<void> {
  await page.getByLabel("العنوان", { exact: true }).fill(title);
  await page.getByLabel("الفئة", { exact: true }).selectOption({ label: "الكتب والدراسة" });
  await page.getByRole("radio", { name: /بحالة جيدة/ }).check();
  await page
    .getByLabel("الوصف", { exact: true })
    .fill("مكتب بحالة جيدة مع درج واحد.\nالمقاس 120 في 60.");
}

/** From step 1 with one ready image to the review step (DEC96: no place step). */
async function toReview(page: Page, title?: string): Promise<void> {
  await next(page);
  await expectStep(page, "المواصفات");
  await fillDetails(page, title);
  await next(page);
  await expectStep(page, "السعر");
  await page.getByLabel("السعر بالريال").fill("٣٥٠");
  await next(page);
  await expectStep(page, "المراجعة والنشر");
}

async function published(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 2, name: "نُشر إعلانك" })).toBeVisible({
    timeout: 15_000,
  });
}

test("/sell: a guest is sent to the login page", async ({ page }) => {
  test.skip(test.info().project.name !== ONE_WIDTH, "one width is enough for a redirect");
  await page.goto("/sell");
  await expect(page).toHaveURL(/\/login\?next=%2Fsell$/);
});

test("TC24 TC68 FR16 every step is right to left, without horizontal scrolling or WCAG 2.2 AA violations, and publishes", async ({
  page,
  playwright,
  baseURL,
}) => {
  const { userId } = await openWizard(page, playwright, baseURL, "sell-layout");
  await expect(page.getByText("الخطوة 1 من 4")).toBeVisible();
  await rtlAndAxe(page);
  await addImage(page);
  await rtlAndAxe(page);

  await next(page);
  await expectStep(page, "المواصفات");
  // The focus follows the step (WCAG 2.4.3).
  await expect(page.getByRole("heading", { level: 2, name: "المواصفات" })).toBeFocused();
  // Next checks the step first: the errors are under their fields.
  await next(page);
  await expect(page.getByText("اكتب عنواناً للإعلان.")).toBeVisible();
  await expect(page.getByLabel("العنوان", { exact: true })).toBeFocused();
  await rtlAndAxe(page);
  await fillDetails(page);
  // DEC103: no counter; the field stops at the limit itself.
  await expect(page.getByLabel("العنوان", { exact: true })).toHaveAttribute("maxlength", "100");
  await next(page);

  await expectStep(page, "السعر");
  // Item د: «مجاني» disables the amount and «قابل للتفاوض»; unchecking gives them back.
  const amount = page.getByLabel("السعر بالريال");
  const negotiable = page.getByLabel("السعر قابل للتفاوض");
  await amount.fill("٣٥٠");
  await negotiable.check();
  await page.getByLabel("مجاني", { exact: true }).check();
  await expect(amount).toBeDisabled();
  await expect(amount).toHaveValue("0");
  await expect(negotiable).toBeDisabled();
  await expect(negotiable).not.toBeChecked();
  await rtlAndAxe(page);
  await page.getByLabel("مجاني", { exact: true }).uncheck();
  await expect(amount).toBeEnabled();
  await expect(amount).toHaveValue("٣٥٠");
  await expect(negotiable).toBeEnabled();
  await expect(negotiable).toBeChecked();
  // DEC98: whole riyals only, never rounded.
  await expect(amount).toHaveAttribute("inputmode", "numeric");
  // The field itself refuses a separator (typed or pasted); the API refusal is in integration.
  await amount.fill("٣٥٠");
  await amount.pressSequentially("٫");
  await amount.press(",");
  await expect(amount).toHaveValue("٣٥٠");
  await rtlAndAxe(page);
  await next(page);

  await expectStep(page, "المراجعة والنشر");
  await expect(page.getByText("مكتب دراسة خشبي")).toBeVisible();
  await expect(page.getByText("350 ريال")).toBeVisible();
  await expect(page.getByText("قابل للتفاوض", { exact: true })).toBeVisible();
  // DEC103 (task m2): no draft note on the review step.
  await expect(page.getByText(/محفوظ في هذا التبويب/)).toHaveCount(0);
  await rtlAndAxe(page);
  await page.getByRole("button", { name: "انشر الإعلان" }).click();
  await published(page);
  await rtlAndAxe(page);
  expect(await listingsOf(userId)).toBe(1);
  // The draft is gone once the listing is published.
  expect(await page.evaluate((key) => sessionStorage.getItem(key), DRAFT_KEY)).toBeNull();

  // Task 4.3: the result opens the listing page. Its images appear once the worker's
  // media.publish has run, with «الصور قيد التجهيز» until then and never a broken image (owner
  // note on task 4.2).
  const broken = brokenImages(page);
  await page.getByRole("link", { name: "اعرض إعلانك" }).click();
  await expect(page).toHaveURL(/\/listing\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("مكتب دراسة خشبي");
  const image = page.getByRole("img", { name: /^صورة 1 من 1/ });
  await expect(async () => {
    if ((await image.count()) === 0) {
      await expect(page.getByText("الصور قيد التجهيز")).toBeVisible();
      await page.reload();
    }
    await expect(image).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth),
    )
    .toBeGreaterThan(0);
  expect(broken).toEqual([]);
});

test("TC07 DEC97 a listing without images is published and shows its category's icon", async ({
  page,
  playwright,
  baseURL,
}) => {
  const { userId } = await openWizard(page, playwright, baseURL, "sell-no-image");
  // DEC103 (task m2): no intro on the images step; the count says the limit.
  await expect(page.getByText("0 من 10")).toBeVisible();
  // No image needed: Next goes on.
  await toReview(page, "سماعات بلا صور");
  await expect(page.getByText("بلا صور", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "انشر الإعلان" }).click();
  await published(page);
  await expect(page.getByText("إعلانك ظاهر الآن في السوق.")).toBeVisible();
  expect(await listingsOf(userId)).toBe(1);

  const broken = brokenImages(page);
  await page.getByRole("link", { name: "اعرض إعلانك" }).click();
  await expect(page).toHaveURL(/\/listing\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("img", { name: "إعلان بلا صور، فئة الكتب والدراسة" })).toBeVisible();
  await expect(page.getByText("الصور قيد التجهيز")).toHaveCount(0);
  // DEC102: no favorite control on the member's own listing.
  await expect(page.getByRole("button", { name: /في المفضلة/ })).toHaveCount(0);
  await rtlAndAxe(page);

  // «إعلاناتي» shows the same placeholder.
  await page.goto("/account/listings");
  await expect(page.getByTestId("no-image")).toBeVisible();
  await expect(page.getByText("الصور قيد التجهيز")).toHaveCount(0);
  await rtlAndAxe(page);
  expect(broken).toEqual([]);
});

test.describe("at one width", () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== ONE_WIDTH, "the flows run at 360 only (item 1)");
  });

  test("TC09 back keeps every value, and a double click publishes once", async ({
    page,
    playwright,
    baseURL,
  }) => {
    const { userId } = await openWizard(page, playwright, baseURL, "sell-back");
    await addImage(page);
    await toReview(page, "آلة حاسبة علمية");
    // An edit link goes to its step with the values kept; the browser's back button returns.
    await page.getByRole("button", { name: "تعديل المواصفات" }).click();
    await expectStep(page, "المواصفات");
    await expect(page.getByLabel("العنوان", { exact: true })).toHaveValue("آلة حاسبة علمية");
    await expect(page.getByRole("radio", { name: /بحالة جيدة/ })).toBeChecked();
    await page.goBack();
    await expectStep(page, "المراجعة والنشر");
    await page.getByRole("button", { name: "السابق" }).click();
    await expectStep(page, "السعر");
    await expect(page.getByLabel("السعر بالريال")).toHaveValue("٣٥٠");
    await next(page);
    await page.getByRole("button", { name: "انشر الإعلان" }).dblclick();
    await published(page);
    expect(await listingsOf(userId)).toBe(1);
  });

  test("TC09 FR22 an answer that never arrived: the retry returns the same listing", async ({
    page,
    playwright,
    baseURL,
  }) => {
    const { userId } = await openWizard(page, playwright, baseURL, "sell-retry");
    await addImage(page);
    await toReview(page);
    const keys: string[] = [];
    let lost = false;
    await page.route("**/api/listings", async (route) => {
      keys.push(route.request().headers()["idempotency-key"] ?? "");
      if (!lost) {
        lost = true;
        // The server publishes, and the answer is lost on the way back.
        await route.fetch();
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "انشر الإعلان" }).click();
    await expect(
      page.getByText("تعذّر إرسال الإعلان. تحقق من الاتصال ثم أعد المحاولة."),
    ).toBeVisible();
    expect(await listingsOf(userId)).toBe(1);
    await page.getByRole("button", { name: "انشر الإعلان" }).click();
    await published(page);
    expect(await listingsOf(userId)).toBe(1);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  test("TC33 FR60 a reload keeps the text; an expired image is picked again and the text stays", async ({
    page,
    playwright,
    baseURL,
  }) => {
    await openWizard(page, playwright, baseURL, "sell-reload");
    await addImage(page);
    await next(page);
    await fillDetails(page, "دراجة هوائية");
    await page.reload();
    // DEC99: restored silently (expectStep checks there is no message).
    await expectStep(page, "المواصفات");
    await expect(page.getByLabel("العنوان", { exact: true })).toHaveValue("دراجة هوائية");
    await expect(page.getByRole("radio", { name: /بحالة جيدة/ })).toBeChecked();

    // RET01: the temporary image is gone (24 hours), as media.cleanup leaves it.
    const draft = await page.evaluate((key) => sessionStorage.getItem(key), DRAFT_KEY);
    const mediaId = (JSON.parse(draft ?? "{}") as { images: { mediaId: string }[] }).images[0]
      ?.mediaId;
    await sql(
      "update public.media_asset set status = 'deleted', expires_at = now() where id = $1",
      [mediaId],
    );
    await page.reload();
    await expectStep(page, "المواصفات");
    await page.getByRole("button", { name: "السابق" }).click();
    await expectStep(page, "الصور");
    await expect(page.getByText("انتهت مدة الصورة المؤقتة. اخترها من جديد.")).toBeVisible();
    await next(page);
    await expect(
      page.getByText("انتظر حتى تجهز كل الصور، أو احذف الصورة التي لم تُقبل."),
    ).toBeVisible();
    await page.getByRole("button", { name: "إزالة الصورة" }).click();
    await addImage(page, "صورة جديدة.png");
    await next(page);
    await expect(page.getByLabel("العنوان", { exact: true })).toHaveValue("دراجة هوائية");
  });

  test("TC82 DEC99 logout removes the draft, and another member in the same tab starts empty", async ({
    page,
    playwright,
    baseURL,
  }) => {
    await openWizard(page, playwright, baseURL, "sell-logout");
    await addImage(page);
    await next(page);
    await fillDetails(page, "طاولة صغيرة");
    expect(await page.evaluate((key) => sessionStorage.getItem(key), DRAFT_KEY)).not.toBeNull();
    await openAccountMenu(page);
    await page.locator("header").first().getByRole("button", { name: "خروج" }).click();
    await expect(page).toHaveURL(/^http:\/\/localhost:\d+\/$/);
    expect(await page.evaluate((key) => sessionStorage.getItem(key), DRAFT_KEY)).toBeNull();

    const other = newEmail("sell-other");
    await signUpThroughApi(playwright, baseURL, other);
    await logIn(page, other);
    await page.goto("/sell");
    await expectStep(page, "الصور");
    await expect(page.getByText("0 من 10")).toBeVisible();

    // DEC99: this member's text is saved too, and restored silently after a reload.
    await next(page);
    await fillDetails(page, "كرسي مكتب");
    expect(await page.evaluate((key) => sessionStorage.getItem(key), DRAFT_KEY)).not.toBeNull();
    await page.reload();
    await expectStep(page, "المواصفات");
    await expect(page.getByLabel("العنوان", { exact: true })).toHaveValue("كرسي مكتب");
  });

  test("DEC100 «انشر مثله» copies a sold listing into a new one; another member gets an empty wizard", async ({
    page,
    playwright,
    baseURL,
  }) => {
    // Two members, two sign-ins and a publication: longer than one flow.
    test.slow();
    const { userId } = await openWizard(page, playwright, baseURL, "sell-like");
    const sold = await insertListing(userId, {
      title: "آلة حاسبة علمية مباعة",
      description: "آلة حاسبة علمية بحالة جيدة مع غطاء.",
      category: "electronics",
      condition: "like_new",
      priceMinor: 12_000,
      status: "sold",
    });
    const [before] = await sql<{ version: number; status: string }>(
      "select version, status::text from public.listing where id = $1",
      [sold],
    );

    await page.goto("/account/listings?status=sold");
    const copy = page.getByRole("link", { name: "انشر إعلاناً مثل: آلة حاسبة علمية مباعة" });
    await expect(copy).toHaveAttribute("href", `/sell?from=${sold}`);
    await copy.click();
    // Once the wizard runs it drops ?from= (a reload restores the draft, DEC100): checking the
    // address in between raced with that (the CI failure on 14bc1df).
    await expect(page).toHaveURL(/\/sell$/);
    await expectStep(page, "الصور");
    // A new listing: no images are copied (DEC97 lets it go without them).
    await expect(page.getByText("0 من 10")).toBeVisible();
    await next(page);
    await expectStep(page, "المواصفات");
    await expect(page.getByLabel("العنوان", { exact: true })).toHaveValue("آلة حاسبة علمية مباعة");
    await expect(page.getByLabel("الوصف", { exact: true })).toHaveValue(
      "آلة حاسبة علمية بحالة جيدة مع غطاء.",
    );
    await expect(page.getByRole("radio", { name: /كالجديد/ })).toBeChecked();
    await page.getByLabel("العنوان", { exact: true }).fill("آلة حاسبة علمية مثلها");
    await next(page);
    await expectStep(page, "السعر");
    await expect(page.getByLabel("السعر بالريال")).toHaveValue("120");
    await expect(page.getByLabel("السعر قابل للتفاوض")).toBeChecked();
    await next(page);
    await expectStep(page, "المراجعة والنشر");
    await page.getByRole("button", { name: "انشر الإعلان" }).click();
    await published(page);

    const rows = await sql<{ id: string; title: string; status: string; price_minor: number }>(
      `select id, title, status::text, price_minor from public.listing
        where seller_id = $1 order by created_at`,
      [userId],
    );
    expect(rows.map((row) => [row.title, row.status, row.price_minor])).toEqual([
      ["آلة حاسبة علمية مباعة", "sold", 12_000],
      ["آلة حاسبة علمية مثلها", "active", 12_000],
    ]);
    const [after] = await sql<{ version: number; status: string }>(
      "select version, status::text from public.listing where id = $1",
      [sold],
    );
    expect(after).toEqual(before);

    // Another member: the same link starts an empty wizard, and says nothing.
    const other = newEmail("sell-like-other");
    await openAccountMenu(page);
    await page.locator("header").first().getByRole("button", { name: "خروج" }).click();
    await expect(page).toHaveURL(/^http:\/\/localhost:\d+\/$/);
    await signUpThroughApi(playwright, baseURL, other);
    await logIn(page, other);
    await page.goto(`/sell?from=${sold}`);
    await expectStep(page, "الصور");
    await next(page);
    await expectStep(page, "المواصفات");
    await expect(page.getByLabel("العنوان", { exact: true })).toHaveValue("");
  });

  test("TC07 an eleventh image is not added, and the member is told", async ({
    page,
    playwright,
    baseURL,
  }) => {
    await openWizard(page, playwright, baseURL, "sell-eleven");
    // The cap is the browser's here (the server's is in integration): no upload is needed.
    await page.route("**/api/uploads/authorize", (route) => route.abort("failed"));
    const buffer = await png(40, 30);
    const files = Array.from({ length: 11 }, (_, index) => ({
      name: `صورة ${String(index + 1)}.png`,
      mimeType: "image/png",
      buffer,
    }));
    await page.getByLabel("اختر صورة").setInputFiles(files);
    await expect(
      page.getByText("اخترت صوراً أكثر من المتبقي، فأُضيفت أول 10 منها فقط."),
    ).toBeVisible();
    await expect(page.getByText("10 من 10")).toBeVisible();
    await expect(page.getByLabel("اختر صورة")).toBeDisabled();
    await expect(
      page.getByText("وصلت إلى 10 صور، وهو الحد الأعلى. احذف صورة لتضيف غيرها."),
    ).toBeVisible();
  });

  test("TC64 API034 refuses a request without the CSRF token, and has no state-changing GET", async ({
    request,
    baseURL,
  }) => {
    const post = await request.post("/api/listings", {
      headers: { origin: baseURL ?? "", "idempotency-key": crypto.randomUUID() },
      data: { title: "x" },
    });
    expect(post.status()).toBe(403);
    expect(((await post.json()) as { code: string }).code).toBe("CSRF_FAILED");
    // Task 4.3: GET is API031, the public search. It reads only (one RL04 count), so a GET still
    // changes no listing.
    const before = await request.get("/api/listings?limit=1");
    expect(before.status()).toBe(200);
    expect(((await before.json()) as { data: unknown[] }).data.length).toBeLessThanOrEqual(1);
    const catalog = await request.get("/api/catalog");
    expect(catalog.status()).toBe(200);
    expect(catalog.headers()["cache-control"]).toBe("public, max-age=300");
    const body = (await catalog.json()) as { data: { categories: unknown[] } };
    expect(body.data.categories).toHaveLength(7);
  });
});

// DEC96: the meeting points are gone, so the server's field error is answered by a route stub (no
// shared reference row changes while other tests run in parallel).
test.describe("at one width, a server field error", () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== ONE_WIDTH, "the flows run at 360 only (item 1)");
  });

  test("section 6.3 a server error goes back to the step of its field", async ({
    page,
    playwright,
    baseURL,
  }) => {
    const { userId } = await openWizard(page, playwright, baseURL, "sell-error");
    await addImage(page);
    await toReview(page);
    await page.route("**/api/listings", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({
          code: "VALIDATION_FAILED",
          field_errors: [{ field: "category_id", code: "unavailable" }],
          trace_id: "00000000000000000000000000000000",
        }),
      });
    });
    await page.getByRole("button", { name: "انشر الإعلان" }).click();
    await expectStep(page, "المواصفات");
    await expect(page.getByText("هذه الفئة لم تعد متاحة. اختر غيرها.")).toBeVisible();
    await expect(page.getByLabel("الفئة", { exact: true })).toBeFocused();
    expect(await listingsOf(userId)).toBe(0);
  });
});
