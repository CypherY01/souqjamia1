// Owner, m2 review (items 1, 2, 13 and 14): the layout faults the review data did not show.
//  - In a long conversation the page itself never scrolls: only the messages and the list do,
//    the head and the box stay in view, and the messages pages have no footer (360 and 1440).
//  - The site header has the same elements at the same places on the home page, the market, a
//    conversation and «حسابي» (360 and 1440).
// The conversations are written as postgres, as app.start_conversation and app.send_message
// would leave them, so a test is not slowed by RL06 and RL07.
import { expect, test, type Page } from "@playwright/test";
import { logIn, newEmail, signUpThroughApi } from "./auth-helpers.ts";
import { insertListing, sql, uniqueWord } from "./market-helpers.ts";

type Playwright = Parameters<typeof signUpThroughApi>[0];

function onlyAt(...projects: string[]): void {
  test.skip(!projects.includes(test.info().project.name), "checked at 360 and 1440");
}

interface Party {
  id: string;
  email: string;
}

async function party(
  playwright: Playwright,
  baseURL: string | undefined,
  name: string,
): Promise<Party> {
  const email = newEmail("layout");
  return { id: await signUpThroughApi(playwright, baseURL, email, name), email };
}

/** A conversation on the listing with `count` messages, «رسالة طويلة N»; returns its id. */
async function conversationWith(
  listingId: string,
  buyer: Party,
  seller: Party,
  count: number,
  senders: "both" | "buyer" = "both",
): Promise<string> {
  // One statement: the members are checked at commit (BR29), with the conversation.
  const [row] = await sql<{ id: string }>(
    `with created as (
       insert into public.conversation (listing_id, buyer_id, seller_id, context_snapshot)
       select l.id, $2, $3, jsonb_build_object('title', l.title, 'price_minor', l.price_minor,
              'is_negotiable', l.is_negotiable, 'thumbnail_media_id', null)
         from public.listing l where l.id = $1
       returning id
     ), members as (
       insert into public.conversation_member (conversation_id, user_id)
       select id, $2 from created union all select id, $3 from created
     )
     select id::text as id from created`,
    [listingId, buyer.id, seller.id],
  );
  const id = row?.id;
  if (id === undefined) throw new Error("no conversation inserted");
  await sql(
    `insert into public.message (conversation_id, message_seq, sender_id, type, body,
                                client_message_id)
     select $1, n, case when $4 = 'buyer' or n % 2 = 1 then $2::uuid else $3::uuid end, 'text',
            'رسالة طويلة ' || n, gen_random_uuid()
       from generate_series(1, $5::int) n`,
    [id, buyer.id, seller.id, senders, count],
  );
  await sql(
    "update public.conversation set last_seq = $2, last_activity_at = now() where id = $1",
    [id, count],
  );
  return id;
}

/** How far the page itself can scroll, in pixels (0 when it fits the window). */
function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
  );
}

test("owner m2 review item 13: in a long conversation only the messages and the list scroll; the head and the box stay, no footer", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360", "desktop-1440");
  const seller = await party(playwright, baseURL, "بائع الإطار");
  const buyer = await party(playwright, baseURL, "مشتري الإطار");
  const word = uniqueWord();
  // 45 messages: every one is on the first page of 50.
  const long = await conversationWith(
    await insertListing(seller.id, { title: `محادثة طويلة ${word}` }),
    buyer,
    seller,
    45,
  );
  // 14 more conversations, so the list is longer than the screen too.
  for (let index = 0; index < 14; index += 1) {
    await conversationWith(
      await insertListing(seller.id, { title: `محادثة ${String(index)} ${word}` }),
      buyer,
      seller,
      1,
    );
  }
  await logIn(page, buyer.email);

  // The list: its own scrolling, and the page does not move.
  await page.goto("/messages");
  const list = page.locator("[data-list-scroll]").first();
  await expect(list.getByRole("link").first()).toBeVisible();
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(1);
  await expect(page.locator("footer")).toBeHidden();

  // The conversation opens on its latest message.
  await page.goto(`/messages/${long}`);
  const area = page.locator("[data-thread-scroll]");
  await expect(area.getByText("رسالة طويلة 45", { exact: true })).toBeInViewport();
  expect(await area.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(1);
  await expect(page.locator("footer")).toBeHidden();

  // Scrolling the messages up moves them only: the head, the box and the page stay.
  await area.hover();
  for (let step = 0; step < 10; step += 1) await page.mouse.wheel(0, -2000);
  await expect(area.getByText("رسالة طويلة 1", { exact: true })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  await expect(page.getByRole("textbox", { name: "رسالتك" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "أرسل", exact: true })).toBeInViewport();
});

/** The header's visible links, buttons and fields: tag, name and box, rounded to pixels. */
async function headerLayout(page: Page): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  return page
    .locator("body > header, body header")
    .first()
    .evaluate((header) =>
      [...header.querySelectorAll("a, button, input:not([type=hidden])")]
        .filter((element) => element.getClientRects().length > 0)
        .map((element) => {
          const box = element.getBoundingClientRect();
          const name = (element.getAttribute("aria-label") ?? element.textContent).trim();
          return [
            element.tagName,
            name,
            Math.round(box.x),
            Math.round(box.y),
            Math.round(box.width),
            Math.round(box.height),
          ].join(" ");
        }),
    );
}

test("owner m2 review item 14: the header is the same on the home page, the market, a conversation and «حسابي»", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("mobile-360", "desktop-1440");
  const seller = await party(playwright, baseURL, "بائع الرأس");
  const buyer = await party(playwright, baseURL, "مشتري الرأس");
  // The buyer's own messages only, so no unread count changes between the pages.
  const conversation = await conversationWith(
    await insertListing(seller.id, { title: `رأس ثابت ${uniqueWord()}` }),
    buyer,
    seller,
    3,
    "buyer",
  );
  await logIn(page, buyer.email);

  await page.goto("/");
  const home = await headerLayout(page);
  expect(home.length).toBeGreaterThan(3);
  for (const path of ["/market", "/account"]) {
    await page.goto(path);
    expect(await headerLayout(page), path).toEqual(home);
  }
  // Owner review of task wa (item 1): on a phone a conversation leaves out the search box and its
  // button; everything else stays where it is. From 48rem it is the same header.
  await page.goto(`/messages/${conversation}`);
  const phone = test.info().project.name === "mobile-360";
  const search = (line: string) => line.startsWith("INPUT ") || line.startsWith("BUTTON بحث ");
  expect(await headerLayout(page), "/messages/{id}").toEqual(
    phone ? home.filter((line) => !search(line)) : home,
  );
});

/** Every visible link and button of the site header that is taller than one control row. */
function wrappedHeaderControls(page: Page): Promise<string[]> {
  return page.getByRole("banner").evaluate((header) =>
    [...header.querySelectorAll<HTMLElement>("a, button")]
      .filter((element) => element.offsetParent !== null)
      .filter((element) => {
        const text = [...element.childNodes].find(
          (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
        );
        if (text === undefined) return false;
        const range = document.createRange();
        range.selectNodeContents(text);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1;
      })
      .map((element) => element.textContent.trim()),
  );
}

test("owner review of 6.1 item 2: «أضف إعلاناً» and the header's buttons stay on one line from 768 to 1440 (800 included)", async ({
  page,
  playwright,
  baseURL,
}) => {
  onlyAt("desktop-1440");
  const member = await party(playwright, baseURL, "عضو اختبار الرأس");
  for (const signedIn of [false, true]) {
    if (signedIn) await logIn(page, member.email);
    for (const width of [768, 800, 900, 1023, 1024, 1040, 1080, 1152, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      // Below 64rem the buttons are in the main menu: open it.
      if (width < 1024)
        await page.getByRole("banner").getByRole("button", { name: "القائمة" }).click();
      const sell = page.getByRole("banner").getByRole("link", { name: "أضف إعلاناً" });
      await expect(sell, `${String(width)} px`).toBeVisible();
      expect(await wrappedHeaderControls(page), `${String(width)} px`).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        ),
        `${String(width)} px`,
      ).toBe(false);
    }
  }
});
