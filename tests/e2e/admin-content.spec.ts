// Task 7.5 (plan/task-7.5.md, DEC115): the content pages of the admin panel, what the owner of a
// hidden content sees, «راجع في الإدارة» and the reserved name in the browser. FR54, API089, API090,
// API117, API118, BR17, BR27, SEC09. Layout and axe at the three widths; the flows at 360. The rules
// are tested in integration (admin-content.test.ts, reserved-names.test.ts).
import { expect, test, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertListing, insertWanted, rtlAndAxe, sql, uniqueWord } from "./market-helpers.ts";

type Playwright = Parameters<typeof signUpThroughApi>[0];
interface Account {
  id: string;
  email: string;
  name: string;
}
const members: string[] = [];

function only360(): void {
  test.skip(test.info().project.name !== "mobile-360", "the flow is the same at every width");
}

async function account(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<Account> {
  const email = newEmail("content");
  const id = await signUpThroughApi(playwright, baseURL, email, name);
  members.push(id);
  return { id, email, name };
}

async function grant(id: string, role: "owner" | "moderator", by: string | null): Promise<void> {
  await sql(
    `insert into public.role_grant (user_id, role, granted_by, reason)
     select $1::uuid, $2::public.app_role, $3::uuid, 'e2e staff'
       from (select set_config('app.role_maintenance', 'on', true)) s`,
    [id, role, by],
  );
}

async function setUp(page: Page, playwright: Playwright, baseURL: string | undefined) {
  const owner = await account(playwright, baseURL, "مالك اختبار المحتوى");
  const member = await account(playwright, baseURL, "صاحب محتوى تجريبي");
  await grant(owner.id, "owner", null);
  await logIn(page, owner.email);
  return { owner, member };
}

/** Hidden as the panel does it, with its log and its notice. */
async function hide(staff: string, type: string, id: string, notice: string): Promise<void> {
  await sql(
    "select app.hide_content($1, $2, $3, 'سبب الإدارة السري', $4::public.report_reason, null)",
    [staff, type, id, notice],
  );
}

async function openForm(page: Page) {
  await page.locator("[data-decide-open]").click();
  const dialog = page.locator("[data-decision-dialog]");
  await expect(dialog).toBeVisible();
  return dialog;
}

test.afterAll(async () => {
  await sql(
    `with s as materialized (select set_config('app.role_maintenance', 'on', true) as v)
     delete from public.role_grant g using s where g.user_id = any($1::uuid[])`,
    [members],
  );
  await sql("delete from app.admin_session where user_id = any($1::uuid[])", [members]);
  await sql(
    `update public.report set status = 'dismissed', closed_at = now(), decision = 'dismiss',
            decision_reason = 'e2e cleanup', decided_by = reporter_id, version = version + 1
      where reporter_id = any($1::uuid[]) and closed_at is null`,
    [members],
  );
});

test("DEC115 b the list's tabs and filter, and a content's page: layout and axe at each width", async ({
  page,
  playwright,
  baseURL,
}) => {
  const { owner, member } = await setUp(page, playwright, baseURL);
  const word = uniqueWord();
  const listing = await insertListing(member.id, { title: `مكتب مخفي ${word}`, noImages: true });
  const wanted = await insertWanted(member.id, { title: `طلب مخفي ${word}` });
  await hide(owner.id, "listing", listing, "fraud");
  await hide(owner.id, "wanted", wanted, "spam");
  await page.goto("/admin");
  await page
    .getByRole("navigation", { name: "أقسام لوحة الإدارة" })
    .getByRole("link", { name: "المحتوى" })
    .click();
  await expect(page).toHaveURL(/\/admin\/content$/);
  await expect(page).toHaveTitle("المحتوى · سوق الجامعة");
  const row = page.locator(`[data-admin-content="${listing}"]`);
  await expect(row).toContainText("احتيال أو نصب");
  await rtlAndAxe(page);
  const types = page.getByRole("navigation", { name: "نوع المحتوى" });
  await types.getByRole("link", { name: /^طلبات \(\d+\)$/ }).click();
  await expect(page.locator(`[data-admin-content="${wanted}"]`)).toBeVisible();
  await types.getByRole("link", { name: /^تقييمات \(\d+\)$/ }).click();
  await expect(types.getByRole("link", { name: /^تقييمات \(\d+\)$/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await rtlAndAxe(page);

  await page.goto(`/admin/content/listing/${listing}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`مكتب مخفي ${word}`);
  await expect(page.locator("[data-content-hidden]")).toContainText("احتيال أو نصب");
  await expect(page.getByRole("link", { name: "افتح الصفحة العامة" })).toHaveCount(0);
  await rtlAndAxe(page);
  await page.goto(`/admin/content/listing/${crypto.randomUUID()}`);
  await expect(page.getByRole("heading", { name: "المحتوى غير متاح" })).toBeVisible();
});

test("BR27 hide, then show again: the reason is required, its owner reads it, no staff text", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  only360();
  const { member } = await setUp(page, playwright, baseURL);
  const word = uniqueWord();
  const listing = await insertListing(member.id, { title: `كرسي ${word}`, noImages: true });
  await page.goto(`/listing/${listing}`);
  await expect(page.getByRole("button", { name: "أبلغ عن الإعلان" })).toHaveCount(0);
  await page.getByRole("link", { name: "راجع في الإدارة" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/content/listing/${listing}$`));
  let dialog = await openForm(page);
  await dialog.getByRole("button", { name: "أخفِ الإعلان" }).click();
  await expect(
    dialog.getByRole("alert").filter({ hasText: "اختر السبب الذي يصل لصاحب المحتوى." }),
  ).toBeVisible();
  await dialog.locator("select").selectOption("fraud");
  await dialog.getByLabel("سبب الإجراء").fill("سر الإدارة هنا.");
  await rtlAndAxe(page);
  await dialog.getByRole("button", { name: "أخفِ الإعلان" }).click();
  await expect(page.getByText("نُفّذ الإجراء.")).toBeVisible();
  await expect(page.locator("[data-admin-content-page='hidden']")).toBeVisible();

  const context = await browser.newContext({ baseURL });
  const mine = await context.newPage();
  await logIn(mine, member.email);
  await mine.goto("/account/listings");
  const notice = mine.locator("[data-moderation-hidden]");
  await expect(notice).toContainText("أخفت إدارة الموقع هذا الإعلان بسبب: احتيال أو نصب");
  await expect(mine.locator("main")).not.toContainText("سر الإدارة");
  await rtlAndAxe(mine);
  await mine.goto(`/account/listings/${listing}/edit`);
  await expect(mine.getByText("لا يمكن تعديل هذا الإعلان")).toBeVisible();
  await expect(mine.locator("main")).toContainText("احتيال أو نصب");

  dialog = await openForm(page);
  await expect(dialog.locator("select")).toHaveCount(0);
  await dialog.getByLabel("سبب الإجراء").fill("راجعناه.");
  await dialog.getByRole("button", { name: "أظهر الإعلان" }).click();
  await expect(page.locator("[data-admin-content-page='visible']")).toBeVisible();
  await mine.goto("/account/listings");
  await expect(mine.locator("[data-moderation-hidden]")).toHaveCount(0);
  await context.close();
});

test("DEC115 d and r an open case takes the form's place; a pending deal shows its warning", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const { owner, member } = await setUp(page, playwright, baseURL);
  const buyer = await account(playwright, baseURL, "مشتري محتوى تجريبي");
  const listing = await insertListing(member.id, { title: "رف عليه صفقة", noImages: true });
  // One statement: a conversation needs its two members at commit (BR29).
  await sql(
    `with c as (
       insert into public.conversation (listing_id, buyer_id, seller_id, context_snapshot, last_seq,
                                        last_activity_at)
       values ($1, $2, $3, jsonb_build_object('title', 'رف عليه صفقة', 'price_minor', 35000,
               'is_negotiable', true, 'thumbnail_media_id', null), 1, now()) returning id),
     m as (insert into public.conversation_member (conversation_id, user_id)
           select c.id, u from c, unnest(array[$2::uuid, $3::uuid]) u),
     g as (insert into public.message (conversation_id, message_seq, sender_id, type,
                                       client_message_id)
           select c.id, 1, $3::uuid, 'deal', gen_random_uuid() from c returning id, conversation_id)
     insert into public.deal (conversation_id, message_id, listing_id, seller_id, buyer_id,
                              seller_confirmed_at, expires_at)
     select g.conversation_id, g.id, $1::uuid, $3::uuid, $2::uuid, now(), now() + interval '7 days'
       from g`,
    [listing, buyer.id, member.id],
  );
  await page.goto(`/admin/content/listing/${listing}`);
  const dialog = await openForm(page);
  const note = dialog.locator("[data-pending-deal]");
  await expect(note).toContainText("عليه صفقة معلّقة تبقى قائمة. إن كان احتيالاً فأوقف الحساب.");
  await expect(note.getByRole("link")).toHaveAttribute("href", `/admin/accounts/${member.id}`);
  await expect(page.locator("main")).not.toContainText(buyer.name);

  const reports = await sql<{ id: string }>(
    `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason, target_label)
     values ($1, 'listing', $2, $3, 'fraud', 'رف عليه صفقة') returning id::text`,
    [buyer.id, listing, member.id],
  );
  // The dialog was open before the report came: 409, the text says so, then the case's link.
  await dialog.locator("select").selectOption("fraud");
  await dialog.getByLabel("سبب الإجراء").fill("نص.");
  await dialog.getByRole("button", { name: "أخفِ الإعلان" }).click();
  await expect(page.locator("[data-content-no-action='open_reports']")).toBeVisible();
  await expect(page.getByRole("link", { name: "افتح القضية" })).toHaveAttribute(
    "href",
    `/admin/reports/${reports[0]?.id ?? ""}`,
  );
  await rtlAndAxe(page);
  expect(owner.id).not.toBe(member.id);
});

test("DEC115 s and c a moderator with an open report keeps «أبلغ» and sees why in the panel", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const owner = await account(playwright, baseURL, "مالك اختبار المحتوى");
  const moderator = await account(playwright, baseURL, "مشرف اختبار المحتوى");
  const member = await account(playwright, baseURL, "صاحب محتوى تجريبي");
  await grant(owner.id, "owner", null);
  await grant(moderator.id, "moderator", owner.id);
  const listing = await insertListing(member.id, { title: "درج تجريبي", noImages: true });
  await logIn(page, moderator.email);
  await page.goto(`/profile/${member.id}`);
  await rtlAndAxe(page);
  await page.locator("[data-report-menu='header'] summary").click();
  await expect(page.locator("[data-admin-review='user']")).toHaveAttribute(
    "href",
    `/admin/accounts/${member.id}`,
  );
  await sql(
    `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason, target_label)
     values ($1, 'user', $2, $2, 'spam', $3)`,
    [moderator.id, member.id, member.name],
  );
  await page.goto(`/listing/${listing}`);
  await expect(page.getByRole("button", { name: "أبلغ عن الإعلان" })).toBeVisible();
  await expect(page.getByRole("link", { name: "راجع في الإدارة" })).toHaveCount(0);
  await page.goto(`/admin/content/listing/${listing}`);
  await expect(page.locator("[data-content-no-action='reporter']")).toContainText(
    "لأن لك بلاغاً مفتوحاً",
  );
  await expect(page.locator("[data-decide-open]")).toHaveCount(0);
});

test("API118 «إعادة ضبط الاسم» from a member's page; the notice opens the profile edit", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  only360();
  const { member } = await setUp(page, playwright, baseURL);
  await page.goto(`/admin/accounts/${member.id}`);
  const dialog = await openForm(page);
  await expect(dialog.getByRole("radio", { name: /إزالة الصورة/ })).toBeDisabled();
  await dialog.getByRole("radio", { name: /إعادة ضبط الاسم/ }).check();
  await dialog.locator("select").selectOption("harassment");
  await dialog.getByLabel("سبب الإجراء").fill("اسم غير لائق.");
  await dialog.getByRole("button", { name: "نفّذ الإجراء" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^عضو \d{4}$/);
  await expect(page.locator("[data-account-action='reset_display_name']")).toContainText(
    member.name,
  );
  const context = await browser.newContext({ baseURL });
  const mine = await context.newPage();
  await logIn(mine, member.email);
  await mine.goto("/notifications");
  await mine.getByText("غيّرت إدارة الموقع اسمك المعروض").first().click();
  await expect(mine).toHaveURL(/\/account\/profile/);
  await context.close();
});

test("DEC115 n the reserved name's message at signup", async ({ page }) => {
  only360();
  await page.goto("/signup");
  await page.locator("#signup-name").fill("إدارة الموقع");
  await page.locator("main form button[type=submit]").click();
  await expect(page.getByText("هذا الاسم محجوز، اختر اسماً آخر.").first()).toBeVisible();
  await rtlAndAxe(page);
});
