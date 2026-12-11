// Task 5.2 (plan/task-5.2.md): messages and the read cursor in the browser. FR31, FR41, FR64,
// BR31, DEC13, DEC14, DEC89, DEC90, API052, API054 to API056, TC13, TC39. The layout and axe of a
// conversation with messages at the three widths; the flows at 360 (Enter at 1440). The rules are
// tested in integration (tests/integration/messages.test.ts).
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { readLocalStack } from "../../scripts/local-supabase.ts";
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
  const email = newEmail("msg");
  return { id: await signUpThroughApi(playwright, baseURL, email, name), email };
}

/** A second signed-in browser for the other party. */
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

/** API055 from the signed-in page. */
async function sendThroughApi(page: Page, conversationId: string, body: string): Promise<void> {
  const status = await page.evaluate(
    async ({ id, text }) => {
      const csrf = await fetch("/api/csrf");
      const token = ((await csrf.json()) as { data: { token: string } }).data.token;
      const response = await fetch(`/api/conversations/${id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": token },
        body: JSON.stringify({ client_message_id: crypto.randomUUID(), body: text }),
      });
      return response.status;
    },
    { id: conversationId, text: body },
  );
  expect(status).toBe(201);
}

function composer(page: Page) {
  return page.getByLabel("رسالتك");
}

async function typeAndSend(page: Page, text: string): Promise<void> {
  const send = page.getByRole("button", { name: "أرسل", exact: true });
  await expect(send).toBeEnabled();
  await composer(page).fill(text);
  await send.click();
}

function bubble(page: Page, text: string, exact = false) {
  return page
    .getByRole("listitem")
    .filter({ has: page.getByText(text, { exact }) })
    .filter({ hasNot: page.getByRole("link") });
}

test("FR31 a conversation with messages is right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  playwright,
  baseURL,
}) => {
  const seller = await party(playwright, baseURL, "بائع رسائل");
  const buyer = await party(playwright, baseURL, "مشتري رسائل");
  const title = `دفتر رسائل ${uniqueWord()}`;
  const listing = await insertListing(seller.id, { title, priceMinor: 2500 });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);
  await sendThroughApi(page, id, "مرحباً، هل الدفتر متاح؟");

  await page.goto(`/messages/${id}`);
  await expect(bubble(page, "مرحباً، هل الدفتر متاح؟")).toBeVisible();
  await expect(composer(page)).toBeVisible();
  await rtlAndAxe(page);
});

test("FR31 FR64 the two parties write; unread, «رسائل جديدة» and the read cursor", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع المحادثة");
  const buyer = await party(playwright, baseURL, "مشتري المحادثة");
  const title = `آلة حاسبة ${uniqueWord()}`;
  const listing = await insertListing(seller.id, { title, priceMinor: 9000 });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);

  await page.goto(`/messages/${id}`);
  await expect(page.getByText("محادثة جديدة", { exact: true })).toBeVisible();
  await typeAndSend(page, "هل الآلة تعمل جيداً؟");
  await expect(bubble(page, "هل الآلة تعمل جيداً؟").getByText("محفوظة")).toBeVisible();
  await expect(composer(page)).toHaveValue("");

  const other = await otherBrowser(browser, baseURL, seller.email);
  try {
    // DEC89: the first message puts it in the seller's inbox, unread, with its preview.
    await other.page.goto("/messages");
    await expect(other.page.getByText("رسائل واردة غير مقروءة: 1")).toBeVisible();
    await expect(other.page.locator("#main-content").getByText("1 غير مقروءة")).toBeVisible();
    await expect(other.page.getByText("هل الآلة تعمل جيداً؟")).toBeVisible();

    await other.page.goto(`/messages/${id}`);
    await expect(other.page.getByText("رسائل جديدة", { exact: true })).toBeVisible();
    await expect(bubble(other.page, "هل الآلة تعمل جيداً؟")).toBeVisible();
    // API056 moves the cursor once the page shows the message.
    await expect
      .poll(
        async () =>
          (
            await sql<{ seq: number }>(
              "select last_read_seq::int as seq from public.conversation_member where conversation_id = $1 and user_id = $2",
              [id, seller.id],
            )
          )[0]?.seq,
      )
      .toBe(1);
    await other.page.goto("/messages");
    await expect(other.page.getByText("رسائل واردة غير مقروءة: 0")).toBeVisible();

    await other.page.goto(`/messages/${id}`);
    await typeAndSend(other.page, "نعم، تعمل.");
    await expect(bubble(other.page, "نعم، تعمل.").getByText("محفوظة")).toBeVisible();

    // Task 5.4 (FR40): Realtime brings what came after the page opened (DEC103: no «تحديث»).
    await expect(bubble(page, "نعم، تعمل.")).toBeVisible({ timeout: 15_000 });
    await page.goto("/messages");
    await expect(page.getByText("أنت:")).toHaveCount(0);
    await expect(page.getByText("نعم، تعمل.")).toBeVisible();
  } finally {
    await other.context.close();
  }
});

test("TC13 a lost answer and a retry save one message only", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع الإعادة");
  const buyer = await party(playwright, baseURL, "مشتري الإعادة");
  const listing = await insertListing(seller.id, { title: `مصباح ${uniqueWord()}` });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);
  // Task 5.4: without Realtime here. Its message.created would fetch the saved message and replace
  // the failed one before the retry (correct, and tested in realtime.spec.ts); TC13 is the retry.
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => {
    void socket.close();
  });
  await page.goto(`/messages/${id}`);

  // The server saves the first attempt, but its answer never reaches the page.
  let dropped = false;
  await page.route(`**/api/conversations/${id}/messages`, async (route) => {
    if (route.request().method() !== "POST" || dropped) return route.continue();
    dropped = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await typeAndSend(page, "رسالة بعد انقطاع");
  const item = bubble(page, "رسالة بعد انقطاع");
  await expect(item.getByText("فشلت")).toBeVisible();
  await item.getByRole("button", { name: "أعد المحاولة" }).click();
  await expect(item.getByText("محفوظة")).toBeVisible();
  await expect(bubble(page, "رسالة بعد انقطاع")).toHaveCount(1);
  const count = await sql<{ n: number }>(
    "select count(*)::int as n from public.message where conversation_id = $1",
    [id],
  );
  expect(count[0]?.n).toBe(1);
});

test("DEC90 the text reaches neither the server's log nor any email", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع الخصوصية");
  const buyer = await party(playwright, baseURL, "مشتري الخصوصية");
  const listing = await insertListing(seller.id, { title: `سماعة ${uniqueWord()}` });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);
  await page.goto(`/messages/${id}`);
  const secret = `سرّي${uniqueWord()}`;
  await typeAndSend(page, `رقمي ${secret}`);
  await expect(bubble(page, secret).getByText("محفوظة")).toBeVisible();
  await page.reload();
  await expect(bubble(page, secret)).toBeVisible();

  expect(readFileSync(serverLogFile(PORT), "utf8")).not.toContain(secret);
  const { mailpitUrl } = readLocalStack();
  const found = (await (
    await fetch(`${mailpitUrl}/api/v1/search?query=${encodeURIComponent(secret)}`)
  ).json()) as { messages_count?: number; messages?: unknown[] };
  expect(found.messages?.length ?? 0).toBe(0);
});

test("plan/screens.md Enter sends and Shift+Enter is a new line on a desktop", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("desktop-1440");
  const seller = await party(playwright, baseURL, "بائع المفاتيح");
  const buyer = await party(playwright, baseURL, "مشتري المفاتيح");
  const listing = await insertListing(seller.id, { title: `لوحة مفاتيح ${uniqueWord()}` });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);
  await page.goto(`/messages/${id}`);
  await expect(page.getByRole("button", { name: "أرسل", exact: true })).toBeEnabled();
  await composer(page).click();
  await page.keyboard.type("السطر الأول");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("السطر الثاني");
  await page.keyboard.press("Enter");
  await expect(bubble(page, "السطر الثاني").getByText("محفوظة")).toBeVisible();
  const body = await sql<{ body: string }>(
    "select body from public.message where conversation_id = $1",
    [id],
  );
  expect(body[0]?.body).toBe("السطر الأول\nالسطر الثاني");
  // The inbox beside the conversation (wide screens), with this one marked.
  await expect(page.getByRole("heading", { level: 2, name: "المحادثات" })).toBeVisible();
  await expect(page.locator('a[aria-current="page"]')).toHaveCount(1);
});

test("DEC89 a hidden other party: no box, only the reason (owner review 2 of m2)", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع موقوف");
  const buyer = await party(playwright, baseURL, "مشتري ينتظر");
  const listing = await insertListing(seller.id, { title: `حقيبة ${uniqueWord()}` });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);
  await sql(
    "update public.account_control set status = 'suspended', suspended_until = now() + interval '7 days' where user_id = $1",
    [seller.id],
  );
  try {
    await page.goto(`/messages/${id}`);
    // Owner review 2 of m2 (item 3): no disabled «أرسل», the one line only.
    await expect(page.getByRole("button", { name: "أرسل", exact: true })).toHaveCount(0);
    await expect(page.getByText("لا يمكن مراسلة هذا العضو الآن.")).toBeVisible();
    await expect(composer(page)).toHaveCount(0);
  } finally {
    await sql(
      "update public.account_control set status = 'active', suspended_until = null where user_id = $1",
      [seller.id],
    );
  }
});

test("FR31 without the app's scripts the messages show, with «رسائل أقدم», and the box waits", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const seller = await party(playwright, baseURL, "بائع بلا سكربت");
  const buyer = await party(playwright, baseURL, "مشتري بلا سكربت");
  const listing = await insertListing(seller.id, { title: `قلم ${uniqueWord()}` });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);
  // 52 messages from the seller in the database (RL07 is the server's; this is a fixture).
  await sql(
    `with c as (update public.conversation set last_seq = 52, last_activity_at = now()
                 where id = $1 returning id)
     insert into public.message (conversation_id, message_seq, sender_id, type, body, client_message_id)
     select $1, n, $2, 'text', 'رسالة قديمة ' || n, gen_random_uuid()
       from generate_series(1, 52) as n`,
    [id, seller.id],
  );

  await page.route(APP_SCRIPTS, (route) => route.abort());
  await page.goto(`/messages/${id}`);
  await expect(bubble(page, "رسالة قديمة 52", true)).toBeVisible();
  await expect(bubble(page, "رسالة قديمة 3", true)).toBeVisible();
  await expect(page.getByText("رسائل جديدة", { exact: true })).toBeVisible();
  // SubmitButton before hydration: «أرسل» with «جارٍ التحميل» for screen readers (task 4.0).
  // Task 5.5: «أرسل عرض سعر» also waits; this is the message box's button.
  await expect(page.getByRole("button", { name: /^أرسل(?! عرض سعر)/ })).toBeDisabled();
  await page.getByRole("link", { name: "رسائل أقدم" }).click();
  await expect(page).toHaveURL(new RegExp(`/messages/${id}\\?before=3$`));
  await expect(bubble(page, "رسالة قديمة 1", true)).toBeVisible();
  // GET never moves the cursor (SEC05).
  const cursor = await sql<{ seq: number }>(
    "select last_read_seq::int as seq from public.conversation_member where conversation_id = $1 and user_id = $2",
    [id, buyer.id],
  );
  expect(cursor[0]?.seq).toBe(0);
});

test("item ي the side list's card follows a sent message, not «لا رسائل بعد» (a stale server part)", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("desktop-1440");
  const seller = await party(playwright, baseURL, "بائع القائمة");
  const buyer = await party(playwright, baseURL, "مشتري القائمة");
  const listing = await insertListing(seller.id, { title: `مسطرة ${uniqueWord()}` });
  await logIn(page, buyer.email);
  const id = await startThroughApi(page, listing);
  await page.goto(`/messages/${id}`);
  // DEC89: the starter's new conversation is listed with no message yet (last_seq 0).
  const card = page.getByRole("listitem").filter({ has: page.locator('a[aria-current="page"]') });
  await expect(card).toContainText("لا رسائل بعد");

  await typeAndSend(page, "هل المسطرة متاحة؟");
  await expect(bubble(page, "هل المسطرة متاحة؟").getByText("محفوظة")).toBeVisible();
  // The card beside the thread shows the message without a reload.
  await expect(card).toContainText("أنت: هل المسطرة متاحة؟");
  await expect(card).not.toContainText("لا رسائل بعد");
});
