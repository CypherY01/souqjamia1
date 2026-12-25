// Task 5.4 (plan/task-5.4.md, DEC92): realtime updates in the browser. FR40, FR41, FR49, TC42,
// TC56. The status line's layout and axe at the three widths; the flows at 360. The channel rules
// (third party, guest, logout, suspension) are tested in integration
// (tests/integration/realtime.test.ts).
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page, type WebSocketRoute } from "@playwright/test";
import { logIn, newEmail, openAccountMenu, signUpThroughApi } from "./auth-helpers.ts";
import { serverLogFile } from "./local-env.ts";
import { insertListing, rtlAndAxe, uniqueWord } from "./market-helpers.ts";
import { PORT } from "./ports.ts";

/** The app's own script files (Next.js chunks); inline scripts still run. */
const APP_SCRIPTS = /\/_next\/static\/chunks\/.+\.js(\?.*)?$/;

// DEC103 (item ق5): no line while the channel works; data-realtime keeps its state, and a small
// line with «تحديث» appears only when it dropped after joining.
const LIVE = '[data-realtime="live"]';
const DROPPED = "انقطع التحديث الفوري، فقد لا تظهر الرسائل الجديدة وحدها.";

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
  const email = newEmail("rt");
  return { id: await signUpThroughApi(playwright, baseURL, email, name), email };
}

async function otherBrowser(browser: Browser, baseURL: string | undefined, email: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await logIn(page, email);
  return { context, page };
}

async function csrfFetch(page: Page, path: string, body: unknown): Promise<number> {
  return page.evaluate(
    async ({ url, payload }) => {
      const csrf = await fetch("/api/csrf");
      const token = ((await csrf.json()) as { data: { token: string } }).data.token;
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": token },
        body: JSON.stringify(payload),
      });
      return response.status;
    },
    { url: path, payload: body },
  );
}

async function startThroughApi(page: Page, listingId: string): Promise<string> {
  const id = await page.evaluate(async (listing) => {
    const csrf = await fetch("/api/csrf");
    const token = ((await csrf.json()) as { data: { token: string } }).data.token;
    const response = await fetch("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": token },
      body: JSON.stringify({ listing_id: listing }),
    });
    return ((await response.json()) as { data: { id: string } }).data.id;
  }, listingId);
  return id;
}

async function say(page: Page, conversationId: string, text: string): Promise<void> {
  const status = await csrfFetch(page, `/api/conversations/${conversationId}/messages`, {
    client_message_id: crypto.randomUUID(),
    body: text,
  });
  expect(status).toBe(201);
}

function bubble(page: Page, text: string) {
  return page
    .getByRole("listitem")
    .filter({ has: page.getByText(text, { exact: true }) })
    .filter({ hasNot: page.getByRole("link") });
}

/** Resolves when a socket opened from now on has joined the member's own channel. */
function memberChannelJoined(page: Page, memberId: string): Promise<void> {
  return new Promise((resolve) => {
    page.on("websocket", (socket) => {
      if (!socket.url().includes("/realtime/")) return;
      socket.on("framereceived", ({ payload }) => {
        const frame = payload.toString();
        if (
          frame.includes("phx_reply") &&
          frame.includes(`user:${memberId}`) &&
          frame.includes('"status":"ok"')
        ) {
          resolve();
        }
      });
    });
  });
}

/** A conversation the buyer started, with the seller's page open on it. */
async function setup(
  page: Page,
  browser: Browser,
  playwright: Playwright,
  baseURL: string | undefined,
) {
  const seller = await party(playwright, baseURL, "بائع فوري");
  const buyer = await party(playwright, baseURL, "مشتري فوري");
  const listing = await insertListing(seller.id, {
    title: `مسطرة فورية ${uniqueWord()}`,
    priceMinor: 1500,
  });
  const other = await otherBrowser(browser, baseURL, buyer.email);
  const id = await startThroughApi(other.page, listing);
  await say(other.page, id, "أول رسالة قبل فتح الصفحة");
  await logIn(page, seller.email);
  return { seller, buyer, other, id };
}

test("TC42 the status line is right to left, without horizontal scrolling or WCAG 2.2 AA violations", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  const { other, id } = await setup(page, browser, playwright, baseURL);
  await page.goto(`/messages/${id}`);
  await expect(page.locator(LIVE)).toBeVisible({ timeout: 15_000 });
  await rtlAndAxe(page);
  await other.context.close();
});

test("TC42 FR40 a new message appears without «تحديث», and the token stays out of storage and logs", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const { other, id } = await setup(page, browser, playwright, baseURL);
  // The body is read as each answer arrives: a token answer of the page before the navigation
  // (the header joins the member's channel too) is discarded by the browser once the page
  // changes, so reading it after page.goto failed at random (task 5.5, CI on b1dc179).
  const seen: { token: string | null } = { token: null };
  page.on("response", (response) => {
    if (!response.url().endsWith("/api/realtime/token") || response.status() !== 200) return;
    response
      .json()
      .then((body: unknown) => {
        seen.token = (body as { data: { token: string } }).data.token;
      })
      .catch(() => undefined);
  });
  await page.goto(`/messages/${id}`);
  await expect(page.locator(LIVE)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => seen.token).not.toBeNull();
  const token = seen.token;
  if (token === null) throw new Error("no Realtime token answer was read");

  await say(other.page, id, "رسالة فورية من المشتري");
  await expect(bubble(page, "رسالة فورية من المشتري")).toBeVisible({ timeout: 10_000 });

  // DEC92: memory only, never browser storage or a readable cookie, and never a log line.
  const stored = await page.evaluate(() =>
    [
      ...Object.keys(localStorage).map((key) => localStorage.getItem(key) ?? ""),
      ...Object.keys(sessionStorage).map((key) => sessionStorage.getItem(key) ?? ""),
      document.cookie,
    ].join("\n"),
  );
  expect(stored).not.toContain(token);
  expect(stored).not.toContain(token.split(".")[1] ?? "token");
  expect(readFileSync(serverLogFile(PORT), "utf8")).not.toContain(token.split(".")[2] ?? "x");
  await other.context.close();
});

test("TC42 FR41 offline then back: the line says it dropped, with «تحديث», and the gap arrives", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  test.setTimeout(90_000);
  const { other, id } = await setup(page, browser, playwright, baseURL);
  // The connection goes through a route we can cut: offline mode does not close an open
  // WebSocket in Chromium. While cut, every new connection closes at once.
  const routes: WebSocketRoute[] = [];
  const network = { up: true };
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => {
    if (!network.up) {
      void socket.close();
      return;
    }
    socket.connectToServer();
    routes.push(socket);
  });
  await page.goto(`/messages/${id}`);
  await expect(page.locator(LIVE)).toBeVisible({ timeout: 15_000 });

  network.up = false;
  for (const socket of routes.splice(0)) await socket.close();
  await expect(page.getByText(DROPPED)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "تحديث", exact: true })).toBeVisible();
  await say(other.page, id, "رسالة أثناء الانقطاع");
  network.up = true;
  // Back online: the channel joins again and fetches what came after the last number (FR41).
  await expect(bubble(page, "رسالة أثناء الانقطاع")).toBeVisible({ timeout: 45_000 });
  await expect(page.locator(LIVE)).toBeVisible({ timeout: 15_000 });
  // Joined again: the line and its button go away.
  await expect(page.getByText(DROPPED)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "تحديث", exact: true })).toHaveCount(0);
  await other.context.close();
});

test("FR40 the header count changes on another page without a reload", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  // At 1440 the header links are in view (at 360 they are in the menu).
  onlyAt("desktop-1440");
  const { seller, other, id } = await setup(page, browser, playwright, baseURL);
  // The seller reads the first message, so the count starts at none. The read (API056) is a
  // request of its own that may end after the channel is live: leaving before its answer showed
  // «1» at first, then the read and the new message made it «1» again, so nothing seemed to
  // change (CI on 3b18c7a; measured in plan/phase-1.md, «اختبارات متقطعة»).
  const read = page.waitForResponse(
    (response) => response.url().endsWith(`/api/conversations/${id}/read`) && response.ok(),
  );
  await page.goto(`/messages/${id}`);
  await expect(page.locator(LIVE)).toBeVisible({ timeout: 15_000 });
  await read;
  // The home page's own join of the member's channel, instead of a fixed wait.
  const joined = memberChannelJoined(page, seller.id);
  await page.goto("/");
  const notifications = page
    .locator("header")
    .first()
    .getByRole("link", { name: /الإشعارات/ });
  await expect(notifications).toBeVisible();
  await expect(notifications).not.toContainText("غير مقروءة");
  await joined;
  await say(other.page, id, "رسالة تغيّر العدد");
  await expect(notifications).toContainText("غير مقروءة", { timeout: 15_000 });
  await other.context.close();
});

/** The member's channel is joined by each page load; the tests below hold or cut that join. */
const PLACES = [
  { where: "the header count", path: "/" },
  { where: "the open inbox", path: "/messages" },
] as const;

/** The number in the header, and on the inbox the message itself in the conversation's row. */
async function showsMessage(page: Page, path: string, text: string): Promise<void> {
  if (path === "/messages") {
    await expect(page.locator("main").getByText(text)).toBeVisible({ timeout: 15_000 });
  }
  const header = page.locator("header").first();
  await expect(header.getByRole("link", { name: /الإشعارات/ })).toContainText("غير مقروءة", {
    timeout: 15_000,
  });
}

/** The seller has read everything and is on the page, with no unread notification. */
async function openRead(page: Page, id: string, path: string): Promise<void> {
  const read = page.waitForResponse(
    (response) => response.url().endsWith(`/api/conversations/${id}/read`) && response.ok(),
  );
  await page.goto(`/messages/${id}`);
  await read;
  await page.goto(path);
  const link = page
    .locator("header")
    .first()
    .getByRole("link", { name: /الإشعارات/ });
  await expect(link).toBeVisible();
  await expect(link).not.toContainText("غير مقروءة");
}

for (const { where, path } of PLACES) {
  test(`FR41 a notification before the join: ${where} reads again at the join`, async ({
    page,
    browser,
    playwright,
    baseURL,
  }) => {
    onlyAt("desktop-1440");
    const { other, id } = await setup(page, browser, playwright, baseURL);
    // The join waits for its token (API120): held on the page under test, so nothing is joined.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gate = { on: false, asked: 0 };
    await page.route("**/api/realtime/token", async (route) => {
      if (gate.on && new URL(page.url()).pathname === path) {
        gate.asked += 1;
        await held;
      }
      await route.continue().catch(() => undefined);
    });
    gate.on = true;
    await openRead(page, id, path);
    await expect.poll(() => gate.asked).toBeGreaterThan(0);
    await say(other.page, id, "رسالة قبل الانضمام");
    release();
    await showsMessage(page, path, "رسالة قبل الانضمام");
    await other.context.close();
  });

  test(`FR41 a notification while disconnected: ${where} reads again when back`, async ({
    page,
    browser,
    playwright,
    baseURL,
  }) => {
    onlyAt("desktop-1440");
    test.setTimeout(90_000);
    const { seller, other, id } = await setup(page, browser, playwright, baseURL);
    const sockets: WebSocketRoute[] = [];
    const network = { up: true, joins: 0 };
    await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => {
      if (!network.up) {
        void socket.close();
        return;
      }
      const server = socket.connectToServer();
      server.onMessage((message) => {
        const frame = message.toString();
        if (
          frame.includes("phx_reply") &&
          frame.includes(`user:${seller.id}`) &&
          frame.includes('"status":"ok"')
        ) {
          network.joins += 1;
        }
        socket.send(message);
      });
      sockets.push(socket);
    });
    await openRead(page, id, path);
    const before = network.joins;
    await page.reload();
    await expect.poll(() => network.joins, { timeout: 15_000 }).toBeGreaterThan(before);
    // The reads of the first join are over, so only a second join can bring the message.
    await page.waitForLoadState("networkidle");
    network.up = false;
    for (const socket of sockets.splice(0)) await socket.close();
    const joined = network.joins;
    await say(other.page, id, "رسالة أثناء الانقطاع");
    network.up = true;
    await expect.poll(() => network.joins, { timeout: 45_000 }).toBeGreaterThan(joined);
    await showsMessage(page, path, "رسالة أثناء الانقطاع");
    await other.context.close();
  });
}

test("FR41 the read at the join never draws a page that is still streaming twice", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  test.setTimeout(90_000);
  const member = await party(playwright, baseURL, "عضو فوري");
  await logIn(page, member.email);
  // Counts the moments with the page's heading both in the page and in the streamed copy that
  // React has not moved yet (CI on 5007163; 3 of 24 loads before the fix, 0 of 48 without it).
  await page.addInitScript(() => {
    const counter = window as unknown as { drawnTwice: number };
    counter.drawnTwice = 0;
    setInterval(() => {
      const main = document.querySelector("#main-content");
      for (const copy of document.querySelectorAll("div[hidden][id^='S:']")) {
        const heading = copy.querySelector("h1")?.textContent;
        if (heading === undefined || main === null || main.contains(copy)) continue;
        for (const shown of main.querySelectorAll("h1")) {
          if (shown.textContent === heading) counter.drawnTwice += 1;
        }
      }
    }, 4);
  });
  for (let load = 0; load < 30; load += 1) {
    const path = ["/account/deals", "/account/reports", "/messages"][load % 3] ?? "/";
    const read = page.waitForResponse((response) =>
      response.url().endsWith("/api/notifications/unread-count"),
    );
    await page.goto(path);
    await read;
    await page.waitForTimeout(300);
    expect(
      await page.evaluate(() => (window as unknown as { drawnTwice: number }).drawnTwice),
      `load ${String(load)} of ${path}`,
    ).toBe(0);
  }
});

test("FR49 TC56 logout closes the Realtime connection", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const { other, id } = await setup(page, browser, playwright, baseURL);
  // Task 5.7 (item 0b): each socket is tied to the document that opened it. The home page left by
  // setup() may open its socket just before page.goto() replaces it; Chrome then never reports
  // that socket's close (neither to Playwright nor in DevTools), though no connection is left at
  // the network level (measured in plan/task-5.7.md). So the test asks about the sockets of the
  // conversation page and of every page after it: the ones a logout must close.
  let documents = 0;
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) documents += 1;
  });
  const sockets: { document: number; closed: boolean }[] = [];
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/realtime/")) return;
    const entry = { document: documents, closed: false };
    sockets.push(entry);
    socket.on("close", () => {
      entry.closed = true;
    });
  });
  await page.goto(`/messages/${id}`);
  await expect(page.locator(LIVE)).toBeVisible({ timeout: 15_000 });
  const conversationPage = documents;
  const watched = () => sockets.filter((socket) => socket.document >= conversationPage);
  expect(watched().length).toBeGreaterThan(0);
  await openAccountMenu(page);
  await page.locator("header").first().getByRole("button", { name: "خروج" }).click();
  await expect(page).toHaveURL(/^http:\/\/localhost:\d+\/$/);
  await expect
    .poll(() => watched().every((socket) => socket.closed), { timeout: 10_000 })
    .toBe(true);
  await other.context.close();
});

test("without JavaScript the messages show, with no Realtime line and no «تحديث» (DEC103)", async ({
  page,
  browser,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360");
  const { other, id } = await setup(page, browser, playwright, baseURL);
  await page.route(APP_SCRIPTS, (route) => route.abort());
  await page.goto(`/messages/${id}`);
  await expect(bubble(page, "أول رسالة قبل فتح الصفحة")).toBeVisible();
  await expect(page.locator('[data-realtime="off"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "تحديث", exact: true })).toHaveCount(0);
  await expect(page.getByText(DROPPED)).toHaveCount(0);
  await other.context.close();
});
