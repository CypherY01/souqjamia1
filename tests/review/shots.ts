// DEC103 (task m2, item ق9): screenshots of the redesigned screens for the owner's review:
//   pnpm review:shots                      (against http://localhost:3000, the owner's pnpm dev)
//   pnpm review:shots http://localhost:3200
// It writes full-length PNGs to review-shots/<date>/<screen>-<width>.png at the repository root
// (in .gitignore, never committed), at 360, 768 and 1440 px.
// Local only (scripts/review-target.ts): the site and both Supabase addresses must be localhost or
// 127.0.0.1. It adds the review data first (pnpm review:listings, which adds nothing twice), gives
// the fake review buyer a new random password for this run only (never printed or stored), and
// signs in through the site's own login page with the real Turnstile widget.
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect, type Page } from "@playwright/test";
import { readLocalStack, REPO_ROOT } from "../../scripts/local-supabase.ts";
import {
  REVIEW_BUYER_EMAIL,
  REVIEW_SELLER_EMAIL,
  seedReviewAvatar,
  seedReviewConversation,
  seedReviewListings,
  seedReviewMessages,
  seedReviewWanted,
} from "../../scripts/review-listings.ts";
import { assertReviewTarget } from "../../scripts/review-target.ts";

const WIDTHS = [
  { width: 360, height: 780 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

async function queryOne<T extends object>(dbUrl: string, text: string, params: unknown[]) {
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    return (await client.query<T>(text, params)).rows[0];
  } finally {
    await client.end();
  }
}

async function setBuyerPassword(
  stack: ReturnType<typeof readLocalStack>,
  password: string,
): Promise<void> {
  const user = await queryOne<{ id: string }>(
    stack.dbUrl,
    "select id::text as id from auth.users where email = $1",
    [REVIEW_BUYER_EMAIL],
  );
  if (user === undefined) throw new Error("حساب مشتري المراجعة غير موجود.");
  const response = await fetch(`${stack.apiUrl}/auth/v1/admin/users/${user.id}`, {
    method: "PUT",
    headers: { apikey: stack.secretKey, "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) throw new Error(`تعذّر تعيين كلمة مرور المراجعة (${String(response.status)}).`);
}

async function logIn(page: Page, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("البريد الإلكتروني").fill(REVIEW_BUYER_EMAIL);
  await page.getByLabel("كلمة المرور", { exact: true }).fill(password);
  await expect(page.locator('[data-turnstile] input[name="cf-turnstile-response"]')).toHaveValue(
    /.+/,
    { timeout: 30_000 },
  );
  await page.getByRole("button", { name: "دخول", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function shoot(page: Page, dir: string, name: string, path: string): Promise<void> {
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await page.goto(path, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(dir, `${name}-${String(size.width)}.png`), fullPage: true });
  }
}

async function main(): Promise<void> {
  const baseURL = process.argv[2] ?? "http://localhost:3000";
  assertReviewTarget(baseURL, "عنوان الموقع");
  const stack = readLocalStack();
  await seedReviewListings(stack);
  await seedReviewWanted(stack);
  await seedReviewAvatar(stack);
  const conversation = await seedReviewConversation(stack);
  if (conversation === null) throw new Error("لم تُضف محادثة المراجعة.");
  await seedReviewMessages(stack, conversation.id);
  const listing = await queryOne<{ id: string }>(
    stack.dbUrl,
    `select l.id::text as id from public.listing l join auth.users u on u.id = l.seller_id
      where u.email = $1 and l.status = 'active' order by l.created_at, l.id limit 1`,
    [REVIEW_SELLER_EMAIL],
  );
  if (listing === undefined) throw new Error("لا إعلان مراجعة نشطاً.");

  const date = new Date().toISOString().slice(0, 10);
  const dir = join(REPO_ROOT, "review-shots", date);
  mkdirSync(dir, { recursive: true });

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL, locale: "ar" });
    const page = await context.newPage();
    // Console errors (a hydration mismatch, a failed request) are printed for the developer.
    page.on("console", (message) => {
      if (message.type() === "error")
        console.error(`[${page.url()}] ${message.text().slice(0, 300)}`);
    });
    await shoot(page, dir, "home-guest", "/");
    const password = randomBytes(24).toString("base64url");
    await setBuyerPassword(stack, password);
    await logIn(page, password);
    await shoot(page, dir, "home", "/");
    await shoot(page, dir, "listing", `/listing/${listing.id}`);
    await shoot(page, dir, "messages", "/messages");
    await shoot(page, dir, "conversation", `/messages/${conversation.id}`);
    await context.close();
  } finally {
    await browser.close();
  }
  console.log(`صور الشاشة في: ${dir}`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
