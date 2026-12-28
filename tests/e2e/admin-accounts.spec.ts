// Task 7.4 (plan/task-7.4.md, DEC114): the members in the admin panel and /restricted in the
// browser. FR54, FR78, API087, API088, DEC113, BR17. The layout and axe of the search and a
// member's page at the three widths; the flows at 360. The rules are tested in integration
// (tests/integration/admin-accounts.test.ts).
import { expect, test, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { rtlAndAxe, sql } from "./market-helpers.ts";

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

/** A name nobody else has: a search for it finds this account alone. */
function word(): string {
  return `عضو${Array.from({ length: 8 }, () =>
    String.fromCharCode(0x628 + Math.floor(Math.random() * 7)),
  ).join("")}`;
}

async function account(
  playwright: Playwright,
  baseURL: string | undefined,
  name = word(),
): Promise<Account> {
  const email = newEmail("accounts");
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

/** An owner signed in, and a member. */
async function setUp(page: Page, playwright: Playwright, baseURL: string | undefined) {
  const owner = await account(playwright, baseURL, "مالك اختبار الأعضاء");
  const member = await account(playwright, baseURL);
  await grant(owner.id, "owner", null);
  await logIn(page, owner.email);
  return { owner, member };
}

async function restrict(
  member: Account,
  actor: string,
  action: "suspend" | "ban",
  notice: string,
): Promise<void> {
  const suspend = action === "suspend";
  await sql(
    `with c as (
       update public.account_control
          set status = $2::public.account_status,
              suspended_until = case when $3::boolean then now() + interval '20 days' end
        where user_id = $1 returning user_id, suspended_until)
     insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
            reason, notice_reason, suspend_days, ends_at, previous_status)
     select $4::uuid, $5::public.moderation_action, 'user', user_id, user_id,
            'سبب الإدارة السري', $6::public.report_reason,
            case when $3::boolean then 30 end, suspended_until, 'active' from c`,
    [member.id, suspend ? "suspended" : "banned", suspend, actor, action, notice],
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
      where reporter_id = any($1::uuid[]) and status in ('received', 'in_review')`,
    [members],
  );
  await sql(
    "update public.account_control set status = 'active', suspended_until = null where user_id = any($1::uuid[])",
    [members],
  );
});

test("DEC114 a to d the search and a member's page: layout, states and axe at each width", async ({
  page,
  playwright,
  baseURL,
}) => {
  const { owner, member } = await setUp(page, playwright, baseURL);
  await restrict(member, owner.id, "suspend", "spam");
  await page.goto("/admin");
  await page
    .getByRole("navigation", { name: "أقسام لوحة الإدارة" })
    .getByRole("link", { name: "الأعضاء" })
    .click();
  await expect(page).toHaveURL(/\/admin\/accounts$/);
  await expect(page).toHaveTitle("الأعضاء · سوق الجامعة");
  await expect(page.locator(`[data-admin-account="${member.id}"]`)).toBeVisible();
  await rtlAndAxe(page);

  const field = page.getByLabel("ابحث عن عضو");
  await field.fill("ا");
  await field.press("Enter");
  await expect(page.getByText("اكتب حرفين على الأقل.")).toBeVisible();
  await page.getByLabel("ابحث عن عضو").fill("لا أحد بهذا الاسم أبداً");
  await page.getByRole("button", { name: "ابحث", exact: true }).click();
  await expect(page.getByRole("heading", { name: "لا أعضاء بهذا البحث" })).toBeVisible();
  await rtlAndAxe(page);
  await page.getByLabel("ابحث عن عضو").fill(member.name);
  await page.getByRole("button", { name: "ابحث", exact: true }).click();
  const rows = page.locator("[data-admin-account]");
  await expect(rows).toHaveCount(1);
  await expect(rows).not.toContainText(member.email);
  await rows.click();

  await expect(page).toHaveURL(new RegExp(`/admin/accounts/${member.id}$`));
  await expect(page.getByRole("heading", { level: 1, name: member.name })).toBeVisible();
  await expect(page.locator("[data-account-state='suspended']")).toBeVisible();
  await expect(page.locator("main [data-account-badge='suspended']")).toHaveText("موقوف");
  await expect(page.getByText(member.email)).toBeVisible();
  // DEC117 n: the suspension once, in the head.
  await expect(page.getByText("موقوف الآن حتى")).toHaveCount(1);
  if (test.info().project.name.includes("1440")) {
    const panel = page.locator("[data-decision-panel] [data-account-form]");
    await expect(panel).toBeVisible();
  } else {
    const dialog = await openForm(page);
    await dialog.getByRole("button", { name: "إلغاء" }).click();
  }
  await rtlAndAxe(page);
});

test("DEC114 n suspend, then the lifting is the first choice; nothing is chosen at the start", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const { member } = await setUp(page, playwright, baseURL);
  await page.goto(`/admin/accounts/${member.id}`);
  let dialog = await openForm(page);
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole("radio").first()).toHaveAccessibleName(/تحذير العضو/);
  await dialog.getByRole("button", { name: "نفّذ الإجراء" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "اختر الإجراء." })).toBeVisible();
  await dialog.getByRole("radio", { name: /إيقاف 7 أيام/ }).check();
  await dialog.getByLabel("سبب الإجراء").fill("إزعاج متكرر.");
  await dialog.getByRole("button", { name: "نفّذ الإجراء" }).click();
  await expect(
    dialog.getByRole("alert").filter({ hasText: "اختر السبب الذي يصل للعضو." }),
  ).toBeVisible();
  await dialog.getByLabel("السبب الذي يصل للعضو").selectOption("harassment");
  await rtlAndAxe(page);
  // The footer stays on the screen while the content scrolls.
  await expect(dialog.getByRole("button", { name: "نفّذ الإجراء" })).toBeInViewport();
  await dialog.getByRole("button", { name: "نفّذ الإجراء" }).click();
  await expect(page.getByText("نُفّذ الإجراء.")).toBeVisible();
  await expect(page.locator("[data-admin-member]")).toHaveAttribute(
    "data-admin-member",
    "suspended",
  );
  await expect(page.locator("[data-account-action='suspend']")).toContainText("إيقاف 7 أيام");

  dialog = await openForm(page);
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole("radio").first()).toHaveAccessibleName(/رفع الإيقاف/);
  await dialog.getByRole("radio", { name: /رفع الإيقاف/ }).check();
  await expect(dialog.getByLabel("السبب الذي يصل للعضو")).toHaveCount(0);
  await dialog.getByLabel("سبب الإجراء").fill("اعتذر العضو.");
  await dialog.getByRole("button", { name: "نفّذ الإجراء" }).click();
  await expect(page.locator("[data-admin-member]")).toHaveAttribute("data-admin-member", "active");
});

test("DEC117 g and n a banned account: the alert in the danger color, lifting first, no ban", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const { owner, member } = await setUp(page, playwright, baseURL);
  await restrict(member, owner.id, "ban", "fraud");
  await page.goto(`/admin/accounts/${member.id}`);
  const alert = page.locator("[data-account-state='banned']");
  await expect(alert).toHaveText("حساب العضو محظور نهائياً.");
  const badge = page.locator("main [data-account-badge='banned'] > *");
  const color = await badge.evaluate((node) => getComputedStyle(node).color);
  await expect(alert).toHaveCSS("color", color);
  await expect(alert).toHaveCSS("border-top-color", color);
  await rtlAndAxe(page);
  const dialog = await openForm(page);
  await expect(dialog.getByRole("radio").first()).toHaveAccessibleName(/رفع الحظر/);
  await expect(dialog.getByRole("radio", { name: /إيقاف|حظر نهائي/ })).toHaveCount(0);
  // The sheet fills the phone's width from the bottom.
  const box = await dialog.boundingBox();
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(800);
  expect(box?.width).toBeGreaterThanOrEqual(345);
  await rtlAndAxe(page);
});

test("DEC114 l «إلغاء» in the password step goes back to the form as it was typed", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const { member } = await setUp(page, playwright, baseURL);
  await page.route("**/api/admin/accounts/*/action", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        code: "REAUTH_REQUIRED",
        message: "REAUTH_REQUIRED",
        trace_id: "e2e",
      }),
    }),
  );
  await page.goto(`/admin/accounts/${member.id}`);
  const dialog = await openForm(page);
  await dialog.getByRole("radio", { name: /حظر نهائي/ }).check();
  await dialog.getByLabel("السبب الذي يصل للعضو").selectOption("fraud");
  await dialog.getByLabel("سبب الإجراء").fill("نص كتبته قبل كلمة المرور.");
  await dialog.getByRole("button", { name: "احظر الحساب نهائياً" }).click();
  await expect(
    dialog.getByRole("alert").filter({ hasText: "أكّد الحظر النهائي أولاً." }),
  ).toBeVisible();
  await dialog.getByLabel("أؤكد حظر هذا الحساب نهائياً.").check();
  await dialog.getByRole("button", { name: "احظر الحساب نهائياً" }).click();
  const step = dialog.locator("[data-reauth-step]");
  await expect(step).toBeVisible();
  // One line, without the account pages' title and note (DEC117).
  await expect(step.getByText("أدخل كلمة المرور ليكتمل الإجراء.", { exact: true })).toBeVisible();
  await expect(step.getByRole("heading")).toHaveCount(0);
  await expect(step.getByText(/الخمس/)).toHaveCount(0);
  await rtlAndAxe(page);
  await dialog.getByRole("button", { name: "إلغاء" }).click();
  await expect(dialog.getByRole("radio", { name: /حظر نهائي/ })).toBeChecked();
  await expect(dialog.getByLabel("سبب الإجراء")).toHaveValue("نص كتبته قبل كلمة المرور.");
  await expect(dialog.getByLabel("أؤكد حظر هذا الحساب نهائياً.")).toBeChecked();
});

test("DEC114 z a moderator with an open report sees why in words, not the action panel", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const owner = await account(playwright, baseURL, "مالك اختبار الأعضاء");
  const moderator = await account(playwright, baseURL, "مشرف اختبار الأعضاء");
  const reporter = await account(playwright, baseURL);
  const member = await account(playwright, baseURL);
  await grant(owner.id, "owner", null);
  await grant(moderator.id, "moderator", owner.id);
  const reports: string[] = [];
  for (const by of [reporter, moderator]) {
    const rows = await sql<{ id: string }>(
      `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason, target_label)
       values ($1, 'user', $2, $2, 'spam', $3) returning id::text`,
      [by.id, member.id, member.name],
    );
    reports.push(rows[0]?.id ?? "");
  }
  await logIn(page, moderator.email);
  await page.goto(`/admin/accounts/${member.id}`);
  await expect(page.locator("[data-account-no-action='reporter']")).toContainText(
    "لأن لك بلاغاً مفتوحاً عليه",
  );
  await expect(page.locator("[data-decide-open]")).toHaveCount(0);
  await expect(page.getByText(member.email)).toHaveCount(0);
  // The other member's case is linked; the moderator's own is not.
  await expect(page.getByRole("heading", { name: "بلاغات مفتوحة: 1" })).toBeVisible();
  await expect(page.locator(`a[href="/admin/reports/${reports[0] ?? ""}"]`)).toContainText(
    "مكرر أو مزعج",
  );
  await expect(page.locator(`a[href="/admin/reports/${reports[1] ?? ""}"]`)).toHaveCount(0);
  await rtlAndAxe(page);
});

test("DEC114 s the last five actions, then «عرض الكل»", async ({ page, playwright, baseURL }) => {
  only360();
  const { owner, member } = await setUp(page, playwright, baseURL);
  await sql(
    `insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
            reason, notice_reason, created_at)
     select $2::uuid, 'warning', 'user', $1::uuid, $1::uuid, 'تحذير ' || n, 'spam',
            now() - make_interval(days => n)
       from generate_series(1, 7) n`,
    [member.id, owner.id],
  );
  await page.goto(`/admin/accounts/${member.id}`);
  await expect(page.locator("[data-account-action]")).toHaveCount(5);
  await page.getByRole("link", { name: "عرض الكل (7)" }).click();
  await expect(page.locator("[data-account-action]")).toHaveCount(7);
});

for (const [action, title, notice, label] of [
  ["suspend", "حسابك موقوف مؤقتاً", "spam", "مكرر أو مزعج"],
  ["ban", "حسابك محظور", "harassment", "إساءة أو مضايقة"],
] as const) {
  test(`DEC114 m BR17 /restricted after a ${action}: the reason's name only`, async ({
    page,
    playwright,
    baseURL,
  }) => {
    only360();
    const owner = await account(playwright, baseURL, "مالك اختبار الأعضاء");
    const member = await account(playwright, baseURL);
    await logIn(page, member.email);
    await restrict(member, owner.id, action, notice);
    await page.goto("/restricted");
    await expect(page.getByText(title)).toBeVisible();
    const reason = page.locator("[data-restriction-reason]");
    await expect(reason).toContainText("السبب:");
    await expect(reason).toContainText(label);
    const main = page.locator("main");
    await expect(main).not.toContainText("سبب الإدارة السري");
    await expect(main).not.toContainText("بلاغ");
    await expect(main).not.toContainText("مبلّغ");
    await rtlAndAxe(page);
  });
}
