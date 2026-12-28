// Task 8.1 (plan/task-8.1.md, DEC119): what members see around the final deletion. FR72, FR73,
// DEC41, TC59: the conversation and the deal of a member deleted for good, a deal whose
// conversation has passed its 365 days, and the deletion page of an account with a management role;
// at the three widths with axe. The rules are tested in integration (account-purge.test.ts and
// retention.test.ts).
import { expect, test, type Browser, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertListing, rtlAndAxe, sql, uniqueWord } from "./market-helpers.ts";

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
  const email = newEmail("retention");
  return { id: await signUpThroughApi(playwright, baseURL, email, name), email };
}

/** A same-origin request from the signed-in page, with the CSRF token. */
async function apiFrom(
  page: Page,
  path: string,
  body: Record<string, unknown>,
): Promise<{ id: string; version: number }> {
  const result = await page.evaluate(
    async ({ url, payload }) => {
      const csrf = await fetch("/api/csrf");
      const token = ((await csrf.json()) as { data: { token: string } }).data.token;
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": token,
          "idempotency-key": crypto.randomUUID(),
        },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { data: { id: string; version: number } };
      return { ok: response.ok, data: json.data };
    },
    { url: path, payload: body },
  );
  expect(result.ok).toBe(true);
  return result.data;
}

/** A conversation with one message and a completed deal, through the real API. */
async function completedDeal(
  page: Page,
  browser: Browser,
  baseURL: string | undefined,
  seller: Party,
  title: string,
): Promise<{ conversation: string; deal: string }> {
  const listing = await insertListing(seller.id, { title, priceMinor: 30_000 });
  const conversation = await apiFrom(page, "/api/conversations", { listing_id: listing });
  const context = await browser.newContext({ baseURL });
  try {
    const sellerPage = await context.newPage();
    await logIn(sellerPage, seller.email);
    await apiFrom(sellerPage, `/api/conversations/${conversation.id}/messages`, {
      client_message_id: crypto.randomUUID(),
      body: "نعم متاح",
    });
    const deal = await apiFrom(sellerPage, "/api/deals", { conversation_id: conversation.id });
    await apiFrom(page, `/api/deals/${deal.id}/confirm`, { expected_version: deal.version });
    return { conversation: conversation.id, deal: deal.id };
  } finally {
    await context.close();
  }
}

test("FR72 TC59 after the other party's final deletion the messages, the item and the deal stay, without the name; RTL and axe", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  const word = uniqueWord();
  const seller = await party(playwright, baseURL, `بائع ${word}`);
  const buyer = await party(playwright, baseURL, "مشتري باقٍ");
  const title = `مكتب ${uniqueWord()}`;
  await logIn(page, buyer.email);
  const made = await completedDeal(page, browser, baseURL, seller, title);
  await sql(
    `update public.account_control
        set deletion_requested_at = now() - interval '31 days', version = version + 1
      where user_id = $1`,
    [seller.id],
  );
  const [purged] = await sql<{ done: boolean }>("select app.purge_account($1) as done", [
    seller.id,
  ]);
  expect(purged?.done).toBe(true);

  await page.goto(`/messages/${made.conversation}`);
  const main = page.getByRole("main");
  await expect(main).toContainText("عضو سابق");
  await expect(main).toContainText("حُذف هذا الحساب، فلا يمكن مراسلته.");
  await expect(main).toContainText("نعم متاح");
  await expect(main).toContainText(title);
  await expect(main).not.toContainText(word);
  await expect(page.getByRole("button", { name: "إرسال", exact: true })).toHaveCount(0);
  await rtlAndAxe(page);

  await page.goto(`/account/deals/${made.deal}`);
  await expect(main).toContainText("عضو سابق");
  await expect(main).toContainText(title);
  await expect(main).not.toContainText(word);
  await expect(page.locator(`a[href="/messages/${made.conversation}"]`).first()).toBeVisible();
  await rtlAndAxe(page);
});

test("DEC119 d a deal outlives its conversation: no link to it, and its address is not found", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع قديم");
  const buyer = await party(playwright, baseURL, "مشتري قديم");
  const title = `رف ${uniqueWord()}`;
  await logIn(page, buyer.email);
  const made = await completedDeal(page, browser, baseURL, seller, title);
  await sql("select app.purge_conversation($1, app.app_now())", [made.conversation]);

  for (const path of [`/account/deals/${made.deal}`, "/account/deals"]) {
    await page.goto(path);
    await expect(page.getByRole("main")).toContainText(title);
    await expect(page.locator(`a[href="/messages/${made.conversation}"]`)).toHaveCount(0);
    await rtlAndAxe(page);
  }
  await page.goto(`/messages/${made.conversation}`);
  await expect(page.getByRole("main")).not.toContainText(title);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("المحادثة غير متاحة");
  await page.goto("/messages");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(title);
});

test("DEC119 h a member with a management role sees the reason in place of the form", async ({
  page,
  playwright,
  baseURL,
}) => {
  const staff = await party(playwright, baseURL, "مشرف تجريبي للحذف");
  const granter = await party(playwright, baseURL, "عضو آخر");
  await sql(
    "insert into public.role_grant (user_id, role, granted_by, reason) values ($1, 'moderator', $2, 'اختبار')",
    [staff.id, granter.id],
  );
  await logIn(page, staff.email);
  await page.goto("/account/delete");
  await expect(
    page.getByText("لا يمكن حذف حساب له دور في الإدارة. يُسحب الدور أولاً."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "احذف حسابي" })).toHaveCount(0);
  await rtlAndAxe(page);
  await sql(
    "update public.role_grant set revoked_at = now(), revoked_by = $2, revoke_reason = 'اختبار' where user_id = $1",
    [staff.id, granter.id],
  );
  await page.reload();
  await expect(page.getByRole("button", { name: "احذف حسابي" })).toBeVisible();
});
