// DEC103 (task m2, item ق9): screenshots of the redesigned screens for the owner's review:
//   pnpm review:shots                      (against http://localhost:3000, the owner's pnpm dev)
//   pnpm review:shots http://localhost:3200
//   pnpm review:shots http://localhost:3200 --only=admin   (task 7.3: the admin screens only)
//   pnpm review:shots http://localhost:3200 --only=accounts (task 7.4: the members and /restricted)
//   pnpm review:shots http://localhost:3200 --only=content (task 7.5: the content and its owner)
// It writes full-length PNGs to review-shots/<date>/<screen>-<width>.png at the repository root
// (in .gitignore, never committed), at 360, 768 and 1440 px.
// Local only (scripts/review-target.ts): the site and both Supabase addresses must be localhost or
// 127.0.0.1. It adds the review data first (pnpm review:listings, which adds nothing twice), gives
// the fake review buyer a new random password for this run only (never printed or stored), and
// signs in through the site's own login page with the real Turnstile widget.
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { readLocalStack, REPO_ROOT } from "../../scripts/local-supabase.ts";
import {
  grantReviewModerator,
  orderReviewTimes,
  REVIEW_BANNED,
  REVIEW_BUYER_EMAIL,
  REVIEW_CONTENT_BUYER,
  REVIEW_CONTENT_MEMBER,
  REVIEW_MODERATOR,
  REVIEW_SELLER_EMAIL,
  REVIEW_SUSPENDED,
  seedReviewAccounts,
  seedReviewAvatar,
  seedReviewCases,
  seedReviewContent,
  seedReviewConversation,
  seedReviewDeals,
  seedReviewListings,
  seedReviewLoad,
  seedReviewMessages,
  REVIEW_REPORT_MARK,
  seedReviewReports,
  seedReviewReviews,
  seedReviewWanted,
  seedReviewWhatsApp,
  setReviewBuyerPassword,
  setReviewPassword,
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

async function queryAll<T extends object>(dbUrl: string, text: string, params: unknown[]) {
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    return (await client.query<T>(text, params)).rows;
  } finally {
    await client.end();
  }
}

async function logIn(
  page: Page,
  password: string,
  email: string = REVIEW_BUYER_EMAIL,
): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("البريد الإلكتروني").fill(email);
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
    await page.goto(path, { waitUntil: "load" });
    // Turnstile keeps the network busy on the auth pages: wait for quiet, at most 5 seconds.
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(dir, `${name}-${String(size.width)}.png`), fullPage: true });
  }
}

/**
 * Task 7.2 (DEC110): a shot of the viewport after an action at each width (an open menu or
 * dialog), from a fresh load of the page.
 */
async function shootAfter(
  page: Page,
  dir: string,
  name: string,
  path: string,
  act: (page: Page) => Promise<void>,
  widths: readonly { width: number; height: number }[] = WIDTHS,
): Promise<void> {
  for (const size of widths) {
    await page.setViewportSize(size);
    await page.goto(path, { waitUntil: "load" });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
    await page.evaluate(() => document.fonts.ready);
    await act(page);
    await page.screenshot({ path: join(dir, `${name}-${String(size.width)}.png`) });
  }
}

/** Opens a ⋮ menu (a native details) and waits for its panel. */
async function openMenu(page: Page, selector: string): Promise<void> {
  const menu = page.locator(selector).last();
  await menu.scrollIntoViewIfNeeded();
  await menu.locator("summary").click();
  await expect(menu).toHaveAttribute("open", "");
}

/** Owner, m2 review item 10: «المواصفات» (step 2) with the condition cards, after step 1. */
async function shootSellDetails(page: Page, dir: string): Promise<void> {
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    // A fresh draft each time: the last width's draft would come back at step 2.
    await page.goto("/sell", { waitUntil: "load" });
    await page.evaluate(() => {
      sessionStorage.clear();
    });
    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "التالي" }).click();
    await expect(page.getByRole("heading", { name: "المواصفات", level: 2 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: join(dir, `sell-step2-${String(size.width)}.png`),
      fullPage: true,
    });
  }
}

/**
 * Task 7.3 (DEC112, DEC113): the four screens of the report queue: «لوحة الإدارة» with the open
 * count, the queue (open, then closed), a message case (the thread with the reported message; the
 * decision panel beside it at 1440), and the decision for the suspended member's case (the dialog
 * below 1440, the panel at 1440) with «تحذير العضو» chosen and «إيقاف 7 أيام» disabled. The review
 * owner signed in less than 5 minutes ago, so /admin starts its admin session by itself.
 */
async function shootAdmin(
  page: Page,
  dir: string,
  stack: ReturnType<typeof readLocalStack>,
): Promise<void> {
  const cases = await seedReviewCases(stack, true);
  if (cases === null) throw new Error("لم تُضف قضايا المراجعة.");
  await shoot(page, dir, "admin-home", "/admin");
  await shoot(page, dir, "admin-reports", "/admin/reports");
  await shoot(page, dir, "admin-reports-closed", "/admin/reports?status=dismissed");
  await shoot(page, dir, "admin-case", `/admin/reports/${cases.message}`);
  await shootAfter(page, dir, "admin-decision", `/admin/reports/${cases.suspended}`, async (p) => {
    const opener = p.locator("[data-decide-open]");
    if ((await opener.count()) > 0) {
      await opener.click();
      await expect(p.locator("[data-decision-dialog]")).toBeVisible();
    }
    await p
      .locator("[data-decision-form]")
      .getByRole("radio", { name: /تحذير العضو/ })
      .check();
  });
  // Owner review of 7.3 (item 6): «حظر نهائي» chosen with its confirmation, at 360 and 1440.
  await shootAfter(
    page,
    dir,
    "admin-ban",
    `/admin/reports/${cases.suspended}`,
    async (p) => {
      await openDecision(p);
      const form = p.locator("[data-decision-form]");
      await form.getByRole("radio", { name: /حظر نهائي/ }).check();
      await form.getByLabel("سبب القرار").fill("نص تجريبي للمراجعة: مخالفات متكررة بعد الإيقاف.");
      const confirm = form.getByLabel("أؤكد حظر هذا الحساب نهائياً.");
      await confirm.check();
      await confirm.scrollIntoViewIfNeeded();
    },
    WIDTHS.filter((size) => size.width !== 768),
  );
  // The password step: the decision answered REAUTH_REQUIRED (a stub for the shot only, so no
  // decision is made; the real answer comes after the 5-minute password window, DEC38).
  await page.route("**/api/admin/reports/*/decision", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        code: "REAUTH_REQUIRED",
        message: "REAUTH_REQUIRED",
        trace_id: "review",
      }),
    }),
  );
  try {
    await shootAfter(page, dir, "admin-reauth", `/admin/reports/${cases.suspended}`, async (p) => {
      await openDecision(p);
      const form = p.locator("[data-decision-form]");
      await form.getByRole("radio", { name: /تحذير العضو/ }).check();
      await form.getByLabel("سبب القرار").fill("نص تجريبي للمراجعة.");
      await form.getByRole("button", { name: "نفّذ القرار" }).click();
      await expect(p.getByText("أدخل كلمة المرور مرة أخرى، ثم يكتمل الإجراء.")).toBeVisible();
      await widgetInside(p);
      await p.getByRole("button", { name: "إلغاء" }).scrollIntoViewIfNeeded();
    });
  } finally {
    await page.unroute("**/api/admin/reports/*/decision");
  }
}

/** Another review account in a browser context of its own, with a password for this run only. */
async function asReviewMember(
  browser: Browser,
  baseURL: string,
  stack: ReturnType<typeof readLocalStack>,
  email: string,
  act: (page: Page) => Promise<void>,
): Promise<void> {
  const password = randomBytes(24).toString("base64url");
  await setReviewPassword(stack, email, password);
  const context = await browser.newContext({ baseURL, locale: "ar" });
  try {
    const page = await context.newPage();
    await logIn(page, password, email);
    await act(page);
  } finally {
    await context.close();
  }
}

/**
 * Task 7.4 (DEC114), the owner's list: the search before, with results and with none; a member's
 * page active, suspended, banned, and with open cases and a long history; the action form with a
 * ban and its confirmation, a lifting, and the password step with «إلغاء»; /restricted suspended
 * and banned with the reason's name; and a moderator whose own report bars them (DEC114 z).
 */
async function shootAccounts(
  page: Page,
  browser: Browser,
  baseURL: string,
  dir: string,
  stack: ReturnType<typeof readLocalStack>,
): Promise<void> {
  await seedReviewCases(stack, true);
  const members = await seedReviewAccounts(stack);
  await shoot(page, dir, "accounts-before", "/admin/accounts");
  await shoot(page, dir, "accounts-results", `/admin/accounts?q=${encodeURIComponent("تجريبي")}`);
  await shoot(
    page,
    dir,
    "accounts-none",
    `/admin/accounts?q=${encodeURIComponent("اسم غير موجود")}`,
  );
  await shoot(page, dir, "account-active", `/admin/accounts/${members.active}`);
  await shoot(page, dir, "account-suspended", `/admin/accounts/${members.suspended}`);
  await shoot(page, dir, "account-banned", `/admin/accounts/${members.banned}`);
  await shoot(page, dir, "account-history", `/admin/accounts/${members.history}`);
  await shoot(page, dir, "account-history-all", `/admin/accounts/${members.history}?history=all`);
  const form = (p: Page) => p.locator("[data-account-form]");
  const fillBan = async (p: Page) => {
    await openDecision(p);
    await form(p)
      .getByRole("radio", { name: /حظر نهائي/ })
      .check();
    await form(p).getByLabel("السبب الذي يصل للعضو").selectOption("harassment");
    await form(p).getByLabel("سبب الإجراء").fill("نص تجريبي للمراجعة: مخالفات متكررة بعد الإيقاف.");
    await form(p).getByLabel("أؤكد حظر هذا الحساب نهائياً.").check();
  };
  await shootAfter(page, dir, "account-ban", `/admin/accounts/${members.history}`, async (p) => {
    await fillBan(p);
    await form(p).getByLabel("أؤكد حظر هذا الحساب نهائياً.").scrollIntoViewIfNeeded();
  });
  await shootAfter(page, dir, "account-lift", `/admin/accounts/${members.suspended}`, async (p) => {
    await openDecision(p);
    await form(p)
      .getByRole("radio", { name: /رفع الإيقاف/ })
      .check();
    await form(p).getByLabel("سبب الإجراء").fill("نص تجريبي للمراجعة: اعتذر العضو.");
    await form(p)
      .getByRole("radio", { name: /رفع الإيقاف/ })
      .scrollIntoViewIfNeeded();
  });
  // The password step: a stub answers REAUTH_REQUIRED, so no action is made.
  await page.route("**/api/admin/accounts/*/action", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        code: "REAUTH_REQUIRED",
        message: "REAUTH_REQUIRED",
        trace_id: "review",
      }),
    }),
  );
  try {
    await shootAfter(
      page,
      dir,
      "account-reauth",
      `/admin/accounts/${members.history}`,
      async (p) => {
        await fillBan(p);
        await form(p).getByRole("button", { name: "احظر الحساب نهائياً" }).click();
        await expect(p.locator("[data-reauth-step]")).toBeVisible();
        await widgetInside(p);
        await p.getByRole("button", { name: "إلغاء" }).scrollIntoViewIfNeeded();
      },
    );
  } finally {
    await page.unroute("**/api/admin/accounts/*/action");
  }
  await asReviewMember(browser, baseURL, stack, REVIEW_SUSPENDED.email, (p) =>
    shoot(p, dir, "restricted-suspended", "/restricted"),
  );
  await asReviewMember(browser, baseURL, stack, REVIEW_BANNED.email, (p) =>
    shoot(p, dir, "restricted-banned", "/restricted"),
  );
  await grantReviewModerator(stack, true);
  try {
    await asReviewMember(browser, baseURL, stack, REVIEW_MODERATOR.email, (p) =>
      shoot(p, dir, "account-moderator-barred", `/admin/accounts/${members.history}`),
    );
  } finally {
    await grantReviewModerator(stack, false);
  }
}

/**
 * Task 7.5 (DEC115), the owner's list: the content list (its three tabs and an empty one); a
 * content's page visible, hidden, with an open case, a hidden review, and the barred moderator;
 * the dialog (hiding with the pending deal's warning, showing again, the name, the avatar); what
 * the member sees (their lists, the deal page of both parties, the notifications); «راجع في
 * الإدارة» on a listing, a review and a profile; and the reserved name's message.
 */
async function shootContent(
  page: Page,
  browser: Browser,
  baseURL: string,
  dir: string,
  stack: ReturnType<typeof readLocalStack>,
  seller: string,
): Promise<void> {
  const content = await seedReviewContent(stack);
  await shoot(page, dir, "content-listings", "/admin/content");
  await shoot(page, dir, "content-wanted", "/admin/content?type=wanted");
  await shoot(page, dir, "content-reviews", "/admin/content?type=review");
  await withoutHiddenReviews(stack, () =>
    shoot(page, dir, "content-empty", "/admin/content?type=review"),
  );
  await shoot(page, dir, "content-visible", `/admin/content/listing/${content.pending}`);
  await shoot(page, dir, "content-hidden", `/admin/content/listing/${content.hiddenListing}`);
  await shoot(page, dir, "content-reported", `/admin/content/listing/${content.reported}`);
  await shoot(page, dir, "content-review", `/admin/content/review/${content.hiddenReview}`);
  const form = (p: Page) => p.locator("[data-content-form], [data-account-form]");
  const reasonText = "نص تجريبي للمراجعة.";
  await shootAfter(
    page,
    dir,
    "content-dialog-hide",
    `/admin/content/listing/${content.pending}`,
    async (p) => {
      await openDecision(p);
      await form(p).locator("select").selectOption("fraud");
      await form(p).getByLabel("سبب الإجراء").fill(reasonText);
    },
  );
  await shootAfter(
    page,
    dir,
    "content-dialog-unhide",
    `/admin/content/wanted/${content.hiddenWanted}`,
    async (p) => {
      await openDecision(p);
      await form(p).getByLabel("سبب الإجراء").fill(reasonText);
    },
  );
  for (const [name, choice] of [
    ["content-dialog-name", /إعادة ضبط الاسم/],
    ["content-dialog-avatar", /إزالة الصورة/],
  ] as const) {
    await shootAfter(page, dir, name, `/admin/accounts/${seller}`, async (p) => {
      await openDecision(p);
      const radio = form(p).getByRole("radio", { name: choice });
      await radio.check();
      await form(p).locator("select").selectOption("inappropriate_content");
      await form(p).getByLabel("سبب الإجراء").fill(reasonText);
      await radio.scrollIntoViewIfNeeded();
    });
  }
  await shoot(page, dir, "content-member-page", `/admin/accounts/${content.member}`);
  await shoot(page, dir, "staff-listing", `/listing/${content.pending}`);
  await shoot(page, dir, "staff-reviews", `/profile/${seller}?tab=reviews`);
  await shootAfter(page, dir, "staff-profile-menu", `/profile/${seller}`, (p) =>
    openMenu(p, "[data-report-menu='header']"),
  );
  await shootAfter(page, dir, "reserved-name-profile", "/account/profile", async (p) => {
    const field = p.locator("input[name='display_name']");
    await field.fill("إدارة الموقع");
    await field.press("Enter");
    await expect(p.getByText("هذا الاسم محجوز، اختر اسماً آخر.").first()).toBeVisible();
  });
  await asReviewMember(browser, baseURL, stack, REVIEW_CONTENT_MEMBER.email, async (p) => {
    await shoot(p, dir, "member-listings", "/account/listings");
    await shoot(p, dir, "member-wanted", "/account/wanted");
    await shoot(p, dir, "member-edit", `/account/listings/${content.hiddenListing}/edit`);
    await shoot(p, dir, "member-deal-author", `/account/deals/${content.deal}`);
    await shoot(p, dir, "member-notifications", "/notifications");
  });
  await asReviewMember(browser, baseURL, stack, REVIEW_CONTENT_BUYER.email, (p) =>
    shoot(p, dir, "member-deal-subject", `/account/deals/${content.deal}`),
  );
  await grantReviewModerator(stack, true);
  try {
    await asReviewMember(browser, baseURL, stack, REVIEW_MODERATOR.email, (p) =>
      shoot(p, dir, "content-moderator-barred", `/admin/content/listing/${content.pending}`),
    );
  } finally {
    await grantReviewModerator(stack, false);
  }
  const guest = await browser.newContext({ baseURL, locale: "ar" });
  try {
    await shootAfter(await guest.newPage(), dir, "reserved-name-signup", "/signup", async (p) => {
      await p.locator("#signup-name").fill("إدارة الموقع");
      await p.locator("main form button[type=submit]").click();
      await expect(p.getByText("هذا الاسم محجوز، اختر اسماً آخر.").first()).toBeVisible();
      await p.locator("#signup-name").scrollIntoViewIfNeeded();
    });
  } finally {
    await guest.close();
  }
}

/** The reviews tab with nothing hidden, for one shot; the hidden ones come back as they were. */
async function withoutHiddenReviews(
  stack: ReturnType<typeof readLocalStack>,
  act: () => Promise<void>,
): Promise<void> {
  const rows = await queryAll<{ id: string; at: string; reason: string }>(
    stack.dbUrl,
    `with old as (select id, moderation_hidden_at::text as at, moderation_reason as reason from public.review
                   where moderation_hidden_at is not null)
     update public.review r set moderation_hidden_at = null, moderation_reason = null, version = r.version + 1
       from old where r.id = old.id returning r.id::text as id, old.at, old.reason`,
    [],
  );
  try {
    await act();
  } finally {
    await queryAll(
      stack.dbUrl,
      `update public.review r set moderation_hidden_at = x.at::timestamptz, moderation_reason = x.reason,
              version = r.version + 1
         from unnest($1::uuid[], $2::text[], $3::text[]) as x(id, at, reason) where r.id = x.id`,
      [rows.map((row) => row.id), rows.map((row) => row.at), rows.map((row) => row.reason)],
    );
  }
}

/** Owner review of 7.4 (item 5): the real widget is solved and lies inside the dialog's content. */
async function widgetInside(page: Page): Promise<void> {
  const widget = page.locator("[data-turnstile]");
  await expect(widget.locator('input[name="cf-turnstile-response"]')).toHaveValue(/.+/, {
    timeout: 30_000,
  });
  const over = await widget.evaluate((node) => {
    const scroll = node.closest("[data-reauth-step] > div");
    return scroll === null ? Number.NaN : scroll.scrollWidth - scroll.clientWidth;
  });
  if (over !== 0) throw new Error(`أداة التحقق خارج حدود الحوار: ${String(over)}px`);
}

/** Below 80rem the decision is a dialog opened from the fixed bar; from 80rem the side panel. */
async function openDecision(page: Page): Promise<void> {
  const opener = page.locator("[data-decide-open]");
  if ((await opener.count()) > 0) {
    await opener.click();
    await expect(page.locator("[data-decision-dialog]")).toBeVisible();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = args.find((arg) => arg.startsWith("--only="))?.slice("--only=".length) ?? null;
  const baseURL = args.find((arg) => !arg.startsWith("--")) ?? "http://localhost:3000";
  assertReviewTarget(baseURL, "عنوان الموقع");
  const stack = readLocalStack();
  await seedReviewListings(stack);
  await seedReviewWanted(stack);
  await seedReviewAvatar(stack);
  const conversation = await seedReviewConversation(stack);
  if (conversation === null) throw new Error("لم تُضف محادثة المراجعة.");
  await seedReviewMessages(stack, conversation.id);
  // Owner, m2 review item 12: a long conversation, 15 conversations and both photo shapes.
  await seedReviewLoad(stack, conversation.id);
  // Task 6.1: one deal in each state for the review buyer.
  await seedReviewDeals(stack);
  // Task 6.2: a review waiting for the owner, shown reviews and a deleted author.
  await seedReviewReviews(stack);
  // Owner review of 6.1 (item 4): message times follow the seq.
  await orderReviewTimes(stack);
  const listing = await queryOne<{ id: string }>(
    stack.dbUrl,
    `select l.id::text as id from public.listing l join auth.users u on u.id = l.seller_id
      where u.email = $1 and l.status = 'active' order by l.created_at, l.id limit 1`,
    [REVIEW_SELLER_EMAIL],
  );
  if (listing === undefined) throw new Error("لا إعلان مراجعة نشطاً.");
  const people = await queryOne<{ seller: string; wanted: string | null }>(
    stack.dbUrl,
    `select u.id::text as seller,
            (select w.id::text from public.wanted_request w where w.requester_id = u.id
              order by w.created_at, w.id limit 1) as wanted
       from auth.users u where u.email = $1`,
    [REVIEW_SELLER_EMAIL],
  );
  if (people === undefined) throw new Error("بائع المراجعة غير موجود.");
  // Task 6.1: the conversation of each review deal, by state (a pending one first).
  const dealShots = await queryAll<{ status: string; conversation: string }>(
    stack.dbUrl,
    `select distinct on (d.status, d.cancel_reason) d.status::text || coalesce('-' || d.cancel_reason::text, '') as status,
            d.conversation_id::text as conversation
       from public.deal d join auth.users u on u.id = d.buyer_id
      where u.email = $1
      order by d.status, d.cancel_reason, d.created_at`,
    [REVIEW_BUYER_EMAIL],
  );

  // Task 6.2: the owner's completed deal (a review waiting for the owner's own).
  const completedDeal = await queryOne<{ id: string }>(
    stack.dbUrl,
    `select d.id::text as id from public.deal d join auth.users u on u.id = d.buyer_id
      where u.email = $1 and d.status = 'completed' order by d.completed_at desc limit 1`,
    [REVIEW_BUYER_EMAIL],
  );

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
    if (only === null) {
      await shoot(page, dir, "home-guest", "/");
      // Phase B (DEC103): the guest pages, then every member page.
      await shoot(page, dir, "login", "/login");
      await shoot(page, dir, "signup", "/signup");
      await shoot(page, dir, "recover", "/recover");
    }
    const password = randomBytes(24).toString("base64url");
    await setReviewBuyerPassword(stack, password);
    await logIn(page, password);
    if (only === "admin") {
      await shootAdmin(page, dir, stack);
      await context.close();
      console.log(`صور الشاشة في: ${dir}`);
      return;
    }
    if (only === "content") {
      await shootContent(page, browser, baseURL, dir, stack, people.seller);
      await context.close();
      console.log(`صور الشاشة في: ${dir}`);
      return;
    }
    if (only === "accounts") {
      await shootAccounts(page, browser, baseURL, dir, stack);
      await context.close();
      console.log(`صور الشاشة في: ${dir}`);
      return;
    }
    await shoot(page, dir, "home", "/");
    await shoot(page, dir, "listing", `/listing/${listing.id}`);
    await shoot(page, dir, "messages", "/messages");
    await shoot(page, dir, "conversation", `/messages/${conversation.id}`);
    // DEC105 (task wa): the conversation without the button (the seller's number off), with it,
    // and before the seller replies (the line); the number stays on for the owner's pnpm dev.
    await seedReviewWhatsApp(stack, false);
    await shoot(page, dir, "conversation-no-whatsapp", `/messages/${conversation.id}`);
    const waiting = await seedReviewWhatsApp(stack, true);
    await shoot(page, dir, "conversation-whatsapp", `/messages/${conversation.id}`);
    if (waiting === null) console.error("لا إعلان حر لمحادثة «قبل رد البائع»، فلم تُصوَّر.");
    else await shoot(page, dir, "conversation-whatsapp-waiting", `/messages/${waiting}`);
    for (const shot of dealShots)
      await shoot(page, dir, `deal-${shot.status}`, `/messages/${shot.conversation}`);
    const memberPages: readonly (readonly [string, string])[] = [
      ["market", "/market"],
      ["market-search", "/market?q=" + encodeURIComponent("لابتوب")],
      ["wanted", "/wanted"],
      ...(people.wanted === null ? [] : [["wanted-item", `/wanted/${people.wanted}`] as const]),
      ["wanted-new", "/wanted/new"],
      ["profile", `/profile/${people.seller}`],
      ["profile-reviews", `/profile/${people.seller}?tab=reviews`],
      ...(completedDeal === undefined
        ? []
        : [["deal-page", `/account/deals/${completedDeal.id}`] as const]),
      ["sell", "/sell"],
      ["notifications", "/notifications"],
      ["account", "/account"],
      ["account-profile", "/account/profile"],
      // DEC105 (owner review of task wa, item 4): its own page; this shot without a number.
      ["account-whatsapp", "/account/whatsapp"],
      ["account-security", "/account/security"],
      ["account-delete", "/account/delete"],
      ["account-listings", "/account/listings"],
      ["account-wanted", "/account/wanted"],
      ["account-favorites", "/account/favorites"],
      ["account-offers", "/account/offers"],
      ["account-deals", "/account/deals"],
      ["account-blocks", "/account/blocks"],
    ];
    for (const [name, path] of memberPages) await shoot(page, dir, name, path);
    // Task 7.2 (DEC110): «أبلغ» in every place, the dialog empty and with an error, «وصل بلاغك»
    // with «احظر هذا العضو أيضاً», «بلاغاتي» empty and with reports, and the 42-message conversation.
    await seedReviewReports(stack, false);
    await shoot(page, dir, "reports-empty", "/account/reports");
    await shoot(page, dir, "long-conversation", `/messages/${conversation.id}`);
    await shootAfter(page, dir, "report-message-menu", `/messages/${conversation.id}`, (p) =>
      openMenu(p, "[data-report-menu='message']"),
    );
    await shootAfter(page, dir, "report-conversation-menu", `/messages/${conversation.id}`, (p) =>
      openMenu(p, "[data-conversation-menu]"),
    );
    // Owner review of 7.2 (item 1): the profile's head with the ⋮ closed, then open.
    await shootAfter(
      page,
      dir,
      "report-profile-closed",
      `/profile/${people.seller}`,
      async () => {},
    );
    await shootAfter(page, dir, "report-profile-menu", `/profile/${people.seller}`, (p) =>
      openMenu(p, "[data-report-menu='header']"),
    );
    await shootAfter(page, dir, "report-dialog", `/listing/${listing.id}`, async (p) => {
      await p.getByRole("button", { name: "أبلغ عن الإعلان" }).click();
      await expect(p.getByRole("dialog", { name: "أبلغ عن الإعلان" })).toBeVisible();
    });
    await shootAfter(page, dir, "report-dialog-error", `/listing/${listing.id}`, async (p) => {
      await p.getByRole("button", { name: "أبلغ عن الإعلان" }).click();
      const dialog = p.getByRole("dialog", { name: "أبلغ عن الإعلان" });
      await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
      await expect(dialog.locator("[data-report-foot-error]")).toBeVisible();
    });
    // A real report of the conversation each width, marked and removed before the next one so
    // each shot is a new report (the 24-hour repeat would answer «سبق»).
    await shootAfter(page, dir, "report-done", `/messages/${conversation.id}`, async (p) => {
      await seedReviewReports(stack, false);
      await openMenu(p, "[data-conversation-menu]");
      await p.locator("[data-conversation-menu] > div > button").first().click();
      const dialog = p.getByRole("dialog", { name: "أبلغ عن المحادثة" });
      await dialog.getByRole("radio", { name: /سبب آخر/ }).check();
      await dialog.getByLabel("اكتب ما حدث", { exact: true }).fill(REVIEW_REPORT_MARK);
      await dialog.getByRole("button", { name: "أرسل البلاغ" }).click();
      await expect(dialog.getByText("وصل بلاغك")).toBeVisible();
    });
    const seeded = await seedReviewReports(stack, true);
    if (seeded < 3) console.error("لا طلب مراجعة للبائع: «بلاغاتي» فيها بلاغان فقط.");
    await shoot(page, dir, "reports", "/account/reports");
    // DEC105: «واتساب» in «حسابي» with a saved number on (without one: account-whatsapp).
    // The review buyer's number is for this shot only, removed afterwards.
    const buyer = await queryOne<{ id: string }>(
      stack.dbUrl,
      "select id::text as id from auth.users where email = $1",
      [REVIEW_BUYER_EMAIL],
    );
    if (buyer !== undefined) {
      // A number the owner set on this account is kept: only the row added here is removed.
      const added = await queryOne<{ user_id: string }>(
        stack.dbUrl,
        `insert into public.member_whatsapp (user_id, country, e164, enabled)
         values ($1, 'SA', '+966500000000', true) on conflict (user_id) do nothing
         returning user_id::text`,
        [buyer.id],
      );
      try {
        await shoot(page, dir, "account-whatsapp-on", "/account/whatsapp");
      } finally {
        if (added !== undefined)
          await queryOne(stack.dbUrl, "delete from public.member_whatsapp where user_id = $1", [
            buyer.id,
          ]);
      }
    }
    await shootSellDetails(page, dir);
    await shootAdmin(page, dir, stack);
    await shootAccounts(page, browser, baseURL, dir, stack);
    await shootContent(page, browser, baseURL, dir, stack, people.seller);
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
