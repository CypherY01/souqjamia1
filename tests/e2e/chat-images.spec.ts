// Task 5.3 (plan/task-5.3.md): chat images in the browser. FR69, BR26, DEC21, DEC91, API037,
// API041, API052, API055, TC41. The layout and axe of a conversation with an image at the three
// widths; the flows at 360. The rules are tested in integration (tests/integration/chat-images.test.ts).
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { readLocalStack } from "../../scripts/local-supabase.ts";
import { png } from "../fixtures/images/index.ts";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { serverLogFile } from "./local-env.ts";
import { insertListing, rtlAndAxe, sql, uniqueWord } from "./market-helpers.ts";
import { PORT } from "./ports.ts";

/** The app's own script files (Next.js chunks); inline scripts still run. */
const APP_SCRIPTS = /\/_next\/static\/chunks\/.+\.js(\?.*)?$/;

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
  const email = newEmail("img");
  return { id: await signUpThroughApi(playwright, baseURL, email, name), email };
}

async function otherBrowser(browser: Browser, baseURL: string | undefined, email: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await logIn(page, email);
  return { context, page };
}

/** API051 from the signed-in page, with the CSRF token, as the contact button sends it. */
async function startThroughApi(page: Page, listingId: string): Promise<string> {
  const result = await page.evaluate(async (id) => {
    const csrf = await fetch("/api/csrf");
    const token = ((await csrf.json()) as { data: { token: string } }).data.token;
    const response = await fetch("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": token },
      body: JSON.stringify({ listing_id: id }),
    });
    return { status: response.status, body: (await response.json()) as { data: { id: string } } };
  }, listingId);
  expect([200, 201]).toContain(result.status);
  return result.body.data.id;
}

/** Picks images in the writing box and waits until each one is ready. */
async function addImages(page: Page, count: number): Promise<void> {
  const input = page.getByLabel(/^أضف صوراً/);
  await expect(input).toBeEnabled();
  const files = await Promise.all(
    Array.from({ length: count }, async (_, index) => ({
      name: `صورة-${String(index + 1)}.png`,
      mimeType: "image/png",
      buffer: await png(320 + index, 240),
    })),
  );
  await input.setInputFiles(files);
  // Owner review 2 of m2: thumbnails without «جاهزة»; the state is on each one.
  await expect(page.locator('[data-chat-thumb][data-phase="ready"]')).toHaveCount(count, {
    timeout: 45_000,
  });
}

async function send(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: "أرسل", exact: true });
  await expect(button).toBeEnabled();
  await button.click();
}

async function chat(page: Page, playwright: Playwright, baseURL: string | undefined) {
  const seller = await party(playwright, baseURL, "بائع صور");
  const buyer = await party(playwright, baseURL, "مشتري صور");
  const listing = await insertListing(seller.id, { title: `كاميرا ${uniqueWord()}` });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);
  await page.goto(`/messages/${id}`);
  return { seller, buyer, id };
}

test("FR69 a conversation with an image is right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await chat(page, playwright, baseURL);
  await addImages(page, 1);
  await send(page);
  await expect(page.getByRole("img", { name: "صورة 1 من 1" })).toBeVisible({ timeout: 15_000 });
  await rtlAndAxe(page);
});

test("owner review 2 of m2: three chosen images are 64px thumbnails with ✕, and the box and «أرسل» stay in view", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await chat(page, playwright, baseURL);
  await addImages(page, 3);
  const thumbs = page.locator("[data-chat-thumb]");
  for (const box of await thumbs.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().toJSON() as DOMRect),
  )) {
    expect(box.height).toBeLessThanOrEqual(65);
    expect(box.width).toBeLessThanOrEqual(65);
  }
  // No file name and no «جاهزة» (the names are صورة-1.png ...).
  await expect(page.getByText(/صورة-\d\.png/)).toHaveCount(0);
  await expect(page.getByText("جاهزة", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^أزل الصورة 1/ })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "رسالتك" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "أرسل", exact: true })).toBeInViewport({
    ratio: 1,
  });
  // ✕ takes one away.
  await page.getByRole("button", { name: /^أزل الصورة 3/ }).click();
  await expect(thumbs).toHaveCount(2);
  await rtlAndAxe(page);
});

test("FR69 DEC91 images with and without text reach the other party, privately", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000);
  onlyAt("mobile-360");
  const { seller, id } = await chat(page, playwright, baseURL);

  // Two images with text, then one without.
  await addImages(page, 2);
  await page.getByLabel("رسالتك").fill("صورتان للكاميرا");
  await send(page);
  await expect(page.getByRole("img", { name: "صورة 2 من 2" })).toBeVisible({ timeout: 15_000 });
  await addImages(page, 1);
  await send(page);
  await expect(page.getByRole("img", { name: "صورة 1 من 1" })).toBeVisible({ timeout: 15_000 });

  const other = await otherBrowser(browser, baseURL, seller.email);
  try {
    // DEC91 d: the inbox says «صورة» for the last message without text.
    await other.page.goto("/messages");
    await expect(other.page.getByText("صورة", { exact: true })).toBeVisible();
    await other.page.goto(`/messages/${id}`);
    await expect(other.page.getByText("صورتان للكاميرا")).toBeVisible();
    const thumbs = other.page.locator('img[src*="/storage/v1/object/sign/media-private/"]');
    await expect(thumbs).toHaveCount(3);
    for (const src of await thumbs.evaluateAll((images) =>
      images.map((image) => (image as HTMLImageElement).src),
    )) {
      expect(src).toContain("/w600.webp");
      expect(src).not.toContain("/media-public/");
    }
    // API041: the large image in a dialog, a 60-second private w1200 link.
    await other.page.getByRole("button", { name: "افتح الصورة 1 من 1 بحجم أكبر" }).click();
    const dialog = other.page.getByRole("dialog", { name: "الصورة 1 من 1" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("img", { name: "صورة 1 من 1" })).toHaveAttribute(
      "src",
      /\/media-private\/.+\/w1200\.webp\?token=/,
    );
    await dialog.getByRole("button", { name: "إغلاق" }).click();
    await expect(dialog).toBeHidden();
  } finally {
    await other.context.close();
  }

  // Nothing of the images in the server's log or any email (BR38, DEC91).
  const images = await sql<{ id: string }>(
    `select a.id::text as id from public.media_asset a where a.context_id = $1`,
    [id],
  );
  expect(images).toHaveLength(3);
  const logText = readFileSync(serverLogFile(PORT), "utf8");
  const { mailpitUrl } = readLocalStack();
  for (const { id: mediaId } of images) {
    expect(logText).not.toContain(mediaId);
    const found = (await (
      await fetch(`${mailpitUrl}/api/v1/search?query=${encodeURIComponent(mediaId)}`)
    ).json()) as { messages?: unknown[] };
    expect(found.messages?.length ?? 0).toBe(0);
  }
});

test("DEC91 without the app's scripts the images of a message show", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90_000);
  onlyAt("mobile-360");
  const { id } = await chat(page, playwright, baseURL);
  await addImages(page, 1);
  await send(page);
  await expect(page.getByRole("img", { name: "صورة 1 من 1" })).toBeVisible({ timeout: 15_000 });

  await page.route(APP_SCRIPTS, (route) => route.abort());
  await page.goto(`/messages/${id}`);
  const image = page.getByRole("img", { name: "صورة 1 من 1" });
  await expect(image).toBeVisible();
  expect(
    await image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
  ).toBeGreaterThan(0);
  // The file input and the large view wait for React (task 4.0).
  await expect(page.getByLabel(/^أضف صوراً/)).toBeDisabled();
});
