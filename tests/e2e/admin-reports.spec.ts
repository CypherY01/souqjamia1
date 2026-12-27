// Task 7.3 (plan/task-7.3.md, DEC112, DEC113): the report queue and a decision in the browser.
// FR54, FR67, API083 to API086, DEC112 c, h, l and y, DEC113. The layout and axe of the queue and
// a case at the three widths; the decision flow at 360. The rules are tested in integration
// (tests/integration/admin-reports.test.ts).
import { expect, test, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { rtlAndAxe, sql } from "./market-helpers.ts";

type Playwright = Parameters<typeof signUpThroughApi>[0];

const members: string[] = [];

function only360(): void {
  test.skip(test.info().project.name !== "mobile-360", "the flow is the same at every width");
}

async function account(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<{ id: string; email: string }> {
  const email = newEmail("cases");
  const id = await signUpThroughApi(playwright, baseURL, email, name);
  members.push(id);
  return { id, email };
}

async function makeOwner(id: string): Promise<void> {
  await sql(
    `insert into public.role_grant (user_id, role, granted_by, reason)
     select $1::uuid, 'owner', null, 'e2e owner'
       from (select set_config('app.role_maintenance', 'on', true)) s`,
    [id],
  );
}

/** A member report as API073 writes it (with the member's snapshot), by a member without a role. */
async function memberCase(reporter: string, target: string, name: string): Promise<string> {
  const rows = await sql<{ id: string }>(
    `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason,
                                details, target_label)
     values ($1, 'user', $2, $2, 'spam', 'يرسل الرابط نفسه لكل الأعضاء.', $3)
     returning id::text`,
    [reporter, target, name],
  );
  const id = rows[0]?.id ?? "";
  await sql(
    `insert into public.report_evidence (report_id, position, captured_at, content)
     values ($1, 1, now(), jsonb_build_object('display_name', $2::text, 'user_id', $3::text))`,
    [id, name, target],
  );
  return id;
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

async function setUp(page: Page, playwright: Playwright, baseURL: string | undefined) {
  const owner = await account(playwright, baseURL, "مالك اختبار البلاغات");
  const reporter = await account(playwright, baseURL, "مبلّغ اختبار البلاغات");
  const member = await account(playwright, baseURL, "عضو مبلّغ عنه للاختبار");
  await makeOwner(owner.id);
  const id = await memberCase(reporter.id, member.id, "عضو مبلّغ عنه للاختبار");
  // The open queue is oldest first (DEC112 l): far in the past, the case is on the first page
  // whatever else the database holds.
  await sql("update public.report set created_at = now() - interval '300 days' where id = $1", [
    id,
  ]);
  await logIn(page, owner.email);
  return { owner, reporter, member, id };
}

test("DEC112 l the queue and a case: layout, menu count and axe at each width", async ({
  page,
  playwright,
  baseURL,
}) => {
  const { id } = await setUp(page, playwright, baseURL);
  await page.goto("/admin");
  await expect(page.locator("[data-home-stat='reports']")).toBeVisible();
  // The oldest waiting first on the home page (this case is far in the past).
  await expect(page.locator("[data-home-oldest]").getByRole("listitem").first()).toBeVisible();
  const nav = page.getByRole("navigation", { name: "أقسام لوحة الإدارة" });
  await nav.getByRole("link", { name: /البلاغات/ }).click();
  await expect(page).toHaveURL(/\/admin\/reports$/);
  await expect(page).toHaveTitle("البلاغات · سوق الجامعة");
  await expect(page.getByRole("heading", { level: 1, name: "البلاغات" })).toBeVisible();
  const link = page.locator(`[data-admin-report="${id}"]`);
  await expect(link).toBeVisible();
  await expect(link).toContainText("عضو: عضو مبلّغ عنه للاختبار");
  await rtlAndAxe(page);

  await link.click();
  await expect(page).toHaveURL(new RegExp(`/admin/reports/${id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("عضو مبلّغ عنه للاختبار");
  await expect(page.getByText("يرسل الرابط نفسه لكل الأعضاء.")).toBeVisible();
  await expect(page.locator("[data-case-evidence]")).toBeVisible();
  const wide = test.info().project.name.includes("1440");
  if (wide) {
    await expect(page.locator("[data-decision-panel]")).toBeVisible();
  } else {
    await expect(page.locator("[data-decide-open]")).toBeVisible();
  }
  // DEC117 a: on a phone the page's action takes the place of the sections' bar.
  if (test.info().project.name === "mobile-360") await expect(nav).toBeHidden();
  else await expect(nav).toBeVisible();
  await rtlAndAxe(page);
});

test("DEC112 y a warning from the dialog closes the case and shows the decision", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const { id, member } = await setUp(page, playwright, baseURL);
  await page.goto(`/admin/reports/${id}`);
  await page.locator("[data-decide-open]").click();
  const dialog = page.locator("[data-decision-dialog]");
  await expect(dialog).toBeVisible();
  // Nothing chosen: the footer says so.
  await dialog.getByRole("button", { name: "نفّذ القرار" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "اختر القرار." })).toBeVisible();
  // DEC117 f: nothing chosen, no effect shown; then the chosen one's only.
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(dialog.getByText("يصل العضو إشعار بالسبب فقط.")).toHaveCount(0);
  await dialog.getByRole("radio", { name: /تحذير العضو/ }).check();
  await expect(dialog.getByText("يصل العضو إشعار بالسبب فقط.")).toBeVisible();
  await expect(dialog.getByText("يُغلق الحساب نهائياً", { exact: false })).toHaveCount(0);
  // DEC117 h: a ready example, then typed over.
  await dialog.getByRole("button", { name: "إلحاح بعد الرفض" }).click();
  await expect(dialog.getByLabel("سبب القرار")).toHaveValue("إلحاح بعد الرفض");
  // DEC112 h: the member's reason starts with the reporter's.
  await expect(dialog.getByLabel("السبب الذي يصل للعضو")).toHaveValue("spam");
  await dialog.getByLabel("سبب القرار").fill("أول مخالفة، تحذير يكفي.");
  await rtlAndAxe(page);
  await dialog.getByRole("button", { name: "نفّذ القرار" }).click();
  await expect(page.locator("[data-case-decided]")).toBeVisible();
  await expect(page.locator("[data-case-decided]")).toContainText("تحذير العضو");
  await expect(page.locator("[data-admin-case]")).toHaveAttribute("data-admin-case", "actioned");
  const notices = await sql<{ n: string }>(
    "select count(*)::text as n from public.notification where recipient_id = $1 and event_type = 'moderation.warned'",
    [member.id],
  );
  expect(notices[0]?.n).toBe("1");
});

test("DEC113 a suspended member's case shows the suspension and disables the 7-day option", async ({
  page,
  playwright,
  baseURL,
}) => {
  only360();
  const { id, member } = await setUp(page, playwright, baseURL);
  await sql(
    `update public.account_control set status = 'suspended', suspended_until = now() + interval '20 days'
      where user_id = $1`,
    [member.id],
  );
  await page.goto(`/admin/reports/${id}`);
  await expect(page.locator("[data-account-state='suspended']")).toBeVisible();
  await page.locator("[data-decide-open]").click();
  const dialog = page.locator("[data-decision-dialog]");
  const seven = dialog.getByRole("radio", { name: /إيقاف 7 أيام/ });
  await expect(seven).toBeDisabled();
  await expect(dialog.getByText("الإيقاف الحالي ينتهي بعد هذا، فلا يمدّده.")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: /إيقاف 30 يوماً/ })).toBeEnabled();
});
