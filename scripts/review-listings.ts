// Task 4.3, item 9 (plan/task-4.3.md): about twenty clearly fake listings for the owner's local
// review of the home page, the market and the search examples, with real processed images:
//   pnpm review:listings
// Owner condition: the local Supabase only. Both addresses must be localhost or 127.0.0.1
// (scripts/review-target.ts); anything else stops before any connection, with a clear message.
// What it writes, as postgres on the local database (the review data, not the member path):
//  - one seller, «بائع مراجعة تجريبي» (review-seller@souqjamia1.test), through the Auth admin
//    API, so the signup trigger makes the profile as for anyone;
//  - per listing: one image made with sharp, processed by the worker's own processImage (WebP
//    master and w150, w600, w1200 without metadata), the private files and their public copies
//    in Storage, the media rows, the listing and its image, published a few hours apart.
// Running it again adds nothing while the seller has listings. pnpm db:reset removes it all.
// At the end it gives the fake review buyer a new random password and prints it with the email on
// this terminal only (owner, m2 review): never in a file or a log.
import { randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { assertReviewTarget } from "./review-target.ts";

export const REVIEW_SELLER_EMAIL = "review-seller@souqjamia1.test";
export const REVIEW_SELLER_NAME = "بائع مراجعة تجريبي";
const DESCRIPTION_LEAD = "إعلان تجريبي للمراجعة المحلية، لا يمثّل غرضاً حقيقياً.";

type Category =
  | "books_study"
  | "electronics"
  | "room_furniture"
  | "university_supplies"
  | "clothing_personal"
  | "vehicles"
  | "other";
type Condition = "new_boxed" | "like_new" | "good" | "fair" | "used";

export interface ReviewListing {
  title: string;
  detail: string;
  category: Category;
  condition: Condition;
  priceMinor: number;
  negotiable: boolean;
}

/** The search examples of plan/task-4.3.md, and a few more for the categories. */
export const REVIEW_LISTINGS: readonly ReviewListing[] = [
  {
    title: "لابتوب لينوفو ثينك باد تجريبي",
    detail: "بحالة ممتازة، رام 16 جيجا.",
    category: "electronics",
    condition: "like_new",
    priceMinor: 180_000,
    negotiable: true,
  },
  {
    title: "لاب توب ديل تجريبي للبيع",
    detail: "مستعمل سنة، البطارية جيدة.",
    category: "electronics",
    condition: "used",
    priceMinor: 120_000,
    negotiable: true,
  },
  {
    title: "لابتوبات مستعملة تجريبية",
    detail: "عندي ثلاثة أجهزة بأسعار مختلفة.",
    category: "electronics",
    condition: "fair",
    priceMinor: 90_000,
    negotiable: true,
  },
  {
    title: "شنطة لابتوب تجريبية",
    detail: "تناسب مقاس 15 بوصة.",
    category: "university_supplies",
    condition: "good",
    priceMinor: 4_500,
    negotiable: false,
  },
  {
    title: "آلة حاسبة علمية تجريبية",
    detail: "مناسبة لمواد الرياضيات.",
    category: "university_supplies",
    condition: "like_new",
    priceMinor: 6_000,
    negotiable: false,
  },
  {
    title: "طاولة دراسة خشبية تجريبية",
    detail: "مع درج صغير.\nالمقاس 120 في 60.",
    category: "room_furniture",
    condition: "good",
    priceMinor: 25_000,
    negotiable: true,
  },
  {
    title: "ثلاجة صغيرة تجريبية للسكن",
    detail: "تعمل بشكل ممتاز.",
    category: "room_furniture",
    condition: "good",
    priceMinor: 40_000,
    negotiable: true,
  },
  {
    title: "كتاب الفيزياء العامة تجريبي",
    detail: "الطبعة الثالثة، بدون كتابة.",
    category: "books_study",
    condition: "good",
    priceMinor: 3_000,
    negotiable: false,
  },
  {
    title: "إطار دراجة هوائية تجريبي",
    detail: "مقاس 26.",
    category: "vehicles",
    condition: "fair",
    priceMinor: 5_000,
    negotiable: true,
  },
  {
    title: "كمبيوتر مكتبي تجريبي",
    detail: "معالج i5 مع شاشة.",
    category: "electronics",
    condition: "used",
    priceMinor: 150_000,
    negotiable: true,
  },
  {
    title: "قارئ كتب إلكترونية تجريبي",
    detail: "شاشة 6 بوصة.",
    category: "electronics",
    condition: "like_new",
    priceMinor: 30_000,
    negotiable: false,
  },
  {
    title: "سماعات ايربودز تجريبية",
    detail: "أصلية مع العلبة.",
    category: "electronics",
    condition: "new_boxed",
    priceMinor: 55_000,
    negotiable: false,
  },
  {
    title: "Laptop HP Pavilion تجريبي",
    detail: "مستعمل، Windows 11.",
    category: "electronics",
    condition: "good",
    priceMinor: 140_000,
    negotiable: true,
  },
  {
    title: "كرسي مكتب مريح تجريبي",
    detail: "قابل للتعديل.",
    category: "room_furniture",
    condition: "good",
    priceMinor: 20_000,
    negotiable: true,
  },
  {
    title: "مكتبة كتب خشبية تجريبية",
    detail: "خمسة رفوف.",
    category: "room_furniture",
    condition: "fair",
    priceMinor: 15_000,
    negotiable: true,
  },
  {
    title: "آيفون 13 برو تجريبي",
    detail: "السعة ١٢٨ جيجا، مع الشاحن.",
    category: "electronics",
    condition: "like_new",
    priceMinor: 250_000,
    negotiable: true,
  },
  {
    title: "مكيف شباك تجريبي",
    detail: "يبرد جيداً، ويحتاج تنظيفاً.",
    category: "room_furniture",
    condition: "used",
    priceMinor: 60_000,
    negotiable: true,
  },
  {
    title: "دراجة هوائية تجريبية",
    detail: "مقاس 26 مع قفل.",
    category: "vehicles",
    condition: "good",
    priceMinor: 35_000,
    negotiable: true,
  },
  {
    title: "جاكيت شتوي تجريبي",
    detail: "مقاس متوسط، لبس مرتين.",
    category: "clothing_personal",
    condition: "like_new",
    priceMinor: 8_000,
    negotiable: false,
  },
  {
    title: "أقلام ومذكرات تجريبية مجانية",
    detail: "مجموعة أقلام ومذكرات فصل سابق.",
    category: "other",
    condition: "used",
    priceMinor: 0,
    negotiable: false,
  },
];

/** Picture colors by category, from the design tokens. */
const PALETTE: Record<Category, readonly [string, string]> = {
  books_study: ["#F5EFE0", "#C59B27"],
  electronics: ["#EAF2EE", "#0B3B2D"],
  room_furniture: ["#FAF9F5", "#4B5563"],
  university_supplies: ["#F5EFE0", "#0B3B2D"],
  clothing_personal: ["#EAF2EE", "#C59B27"],
  vehicles: ["#06241B", "#FAF9F5"],
  other: ["#FAF9F5", "#0B3B2D"],
};

export interface ReviewStack {
  apiUrl: string;
  secretKey: string;
  dbUrl: string;
}

/** What the script writes with; replaced in the unit test, which never reaches them. */
export interface ReviewDeps {
  connect(dbUrl: string): Promise<Pick<pg.Client, "query" | "end">>;
  fetch: typeof fetch;
}

const realDeps: ReviewDeps = {
  async connect(dbUrl) {
    const { default: pg } = await import("pg");
    const client = new pg.Client({ connectionString: dbUrl });
    await client.connect();
    return client;
  },
  fetch: (input, init) => fetch(input, init),
};

function picture(category: Category, index: number): string {
  const [background, shape] = PALETTE[category];
  const x = 200 + (index % 5) * 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="${background}"/><circle cx="${String(x)}" cy="300" r="160" fill="${shape}"/></svg>`;
}

type Db = Pick<pg.Client, "query" | "end">;

interface Tools {
  toPng(svg: string): Promise<Buffer>;
  process(
    source: Buffer,
  ): Promise<
    readonly { variant: string; data: Buffer; sha256: string; width: number; height: number }[]
  >;
  upload(bucket: string, key: string, data: Buffer): Promise<void>;
}

async function loadTools(stack: ReviewStack): Promise<Tools> {
  const [{ default: sharp }, { processImage }, { createMediaStorage }] = await Promise.all([
    import("sharp"),
    import("../apps/worker/src/media/process.ts"),
    import("../apps/worker/src/media/storage.ts"),
  ]);
  const storage = createMediaStorage(
    { url: stack.apiUrl, secretKey: stack.secretKey },
    new AbortController().signal,
  );
  return {
    toPng: (svg) => sharp(Buffer.from(svg)).png().toBuffer(),
    process: (source) => processImage({ bytes: source, declaredMime: "image/png" }),
    upload: (bucket, key, data) => storage.upload(bucket, key, data, "image/webp"),
  };
}

/** One review listing with one processed image and its public copies; returns its id. */
async function insertReviewListing(
  db: Db,
  tools: Tools,
  input: {
    sellerId: string;
    categoryId: string | undefined;
    item: ReviewListing;
    svg: string;
    width: number;
    height: number;
    hoursAgo: number;
  },
): Promise<string> {
  const source = await tools.toPng(input.svg);
  const files = await tools.process(source);
  const mediaId = randomUUID();
  for (const file of files) {
    const key = `${mediaId}/${file.variant}.webp`;
    await tools.upload("media-private", key, file.data);
    if (file.variant !== "master") await tools.upload("media-public", key, file.data);
  }
  await db.query("begin");
  try {
    await db.query(
      `insert into public.media_asset
         (id, owner_id, purpose, quarantine_key, status, bytes, mime, width, height,
          checksum_sha256, upload_expires_at, processed_at, raw_removed_at)
       values ($1, $2, 'listing', $3, 'ready', $4, 'image/png', $6, $7,
               sha256($5::bytea), app.app_now(), app.app_now(), app.app_now())`,
      [
        mediaId,
        input.sellerId,
        randomBytes(16).toString("hex"),
        source.length,
        source,
        input.width,
        input.height,
      ],
    );
    for (const file of files) {
      for (const visibility of file.variant === "master" ? ["private"] : ["private", "public"]) {
        await db.query(
          `insert into public.media_derivative
             (media_id, variant, visibility, bucket, object_key, bytes, sha256, width, height)
           values ($1, $2, $3, $4, $5, $6, decode($7, 'hex'), $8, $9)`,
          [
            mediaId,
            file.variant,
            visibility,
            visibility === "private" ? "media-private" : "media-public",
            `${mediaId}/${file.variant}.webp`,
            file.data.length,
            file.sha256,
            file.width,
            file.height,
          ],
        );
      }
    }
    const listing = await db.query<{ id: string }>(
      `insert into public.listing
         (seller_id, category_id, title, description, condition, price_minor,
          is_negotiable, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7,
               app.app_now() - make_interval(hours => $8), app.app_now() - make_interval(hours => $8))
       returning id::text as id`,
      [
        input.sellerId,
        input.categoryId,
        input.item.title,
        `${DESCRIPTION_LEAD}\n${input.item.detail}`,
        input.item.condition,
        input.item.priceMinor,
        input.item.negotiable,
        input.hoursAgo,
      ],
    );
    const id = listing.rows[0]?.id;
    if (id === undefined) throw new Error("no review listing inserted");
    await db.query(
      "insert into public.listing_image (listing_id, media_id, position) values ($1, $2, 1)",
      [id, mediaId],
    );
    await db.query("commit");
    return id;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

/** Adds the review listings; returns how many it added (0 when they are already there). */
export async function seedReviewListings(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<number> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");

  const db = await deps.connect(stack.dbUrl);
  try {
    const existing = await db.query<{ id: string; listings: string }>(
      `select u.id::text as id,
              (select count(*) from public.listing l where l.seller_id = u.id)::text as listings
         from auth.users u where u.email = $1`,
      [REVIEW_SELLER_EMAIL],
    );
    let sellerId = existing.rows[0]?.id;
    if (sellerId !== undefined && existing.rows[0]?.listings !== "0") return 0;

    if (sellerId === undefined) {
      const versions = await db.query<{ terms: string; privacy: string }>(
        `select app.current_policy_version('terms') as terms,
                app.current_policy_version('privacy') as privacy`,
      );
      const created = await deps.fetch(`${stack.apiUrl}/auth/v1/admin/users`, {
        method: "POST",
        headers: { apikey: stack.secretKey, "content-type": "application/json" },
        body: JSON.stringify({
          email: REVIEW_SELLER_EMAIL,
          password: randomBytes(24).toString("base64url"),
          email_confirm: true,
          user_metadata: {
            display_name: REVIEW_SELLER_NAME,
            terms_version: versions.rows[0]?.terms,
            privacy_version: versions.rows[0]?.privacy,
          },
        }),
      });
      if (!created.ok)
        throw new Error(`Auth admin API refused the review seller (${String(created.status)}).`);
      sellerId = ((await created.json()) as { id: string }).id;
    }

    const tools = await loadTools(stack);
    const categories = await db.query<{ id: string; key: Category }>(
      "select id::text as id, key::text as key from public.category",
    );
    const categoryId = new Map(categories.rows.map((row) => [row.key, row.id]));

    for (const [index, item] of REVIEW_LISTINGS.entries()) {
      await insertReviewListing(db, tools, {
        sellerId,
        categoryId: categoryId.get(item.category),
        item,
        svg: picture(item.category, index),
        width: 800,
        height: 600,
        hoursAgo: index * 3,
      });
    }
    return REVIEW_LISTINGS.length;
  } finally {
    await db.end();
  }
}

/** Task 4.6, owner item 9: ten clearly fake wanted requests of the same review member. */
export const REVIEW_WANTED: readonly {
  title: string;
  detail: string;
  category: Category;
  budgetMinor: number | null;
  urgent: boolean;
}[] = [
  {
    title: "مطلوب لابتوب تجريبي للدراسة",
    detail: "أي ماركة بحالة جيدة.",
    category: "electronics",
    budgetMinor: 150_000,
    urgent: true,
  },
  {
    title: "أبحث عن لاب توب تجريبي مستعمل",
    detail: "ميزانيتي محدودة.",
    category: "electronics",
    budgetMinor: null,
    urgent: false,
  },
  {
    title: "مطلوب كتاب الفيزياء العامة تجريبي",
    detail: "الطبعة الثالثة أو الرابعة.",
    category: "books_study",
    budgetMinor: 2_500,
    urgent: false,
  },
  {
    title: "مطلوب ثلاجة صغيرة تجريبية",
    detail: "للسكن، قبل بداية الفصل.",
    category: "room_furniture",
    budgetMinor: 35_000,
    urgent: true,
  },
  {
    title: "أطلب مذكرات تجريبية مجاناً",
    detail: "مذكرات مادة الرياضيات من فصل سابق.",
    category: "books_study",
    budgetMinor: 0,
    urgent: false,
  },
  {
    title: "مطلوب آلة حاسبة علمية تجريبية",
    detail: "للاختبار النهائي.",
    category: "university_supplies",
    budgetMinor: 5_000,
    urgent: true,
  },
  {
    title: "مطلوب كرسي مكتب تجريبي",
    detail: "مريح وقابل للتعديل.",
    category: "room_furniture",
    budgetMinor: null,
    urgent: false,
  },
  {
    title: "مطلوب دراجة هوائية تجريبية",
    detail: "مقاس 26 أو 28.",
    category: "vehicles",
    budgetMinor: 30_000,
    urgent: false,
  },
  {
    title: "مطلوب جاكيت شتوي تجريبي",
    detail: "مقاس متوسط.",
    category: "clothing_personal",
    budgetMinor: 10_000,
    urgent: false,
  },
  {
    title: "مطلوب شاحن لابتوب تجريبي",
    detail: "منفذ USB-C بقدرة 65 واط.",
    category: "other",
    budgetMinor: 6_000,
    urgent: true,
  },
];

/** Adds the review wanted requests; returns how many (0 when the member already has some). */
export async function seedReviewWanted(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<number> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    const existing = await db.query<{ id: string; wanted: string }>(
      `select u.id::text as id,
              (select count(*) from public.wanted_request w where w.requester_id = u.id)::text as wanted
         from auth.users u where u.email = $1`,
      [REVIEW_SELLER_EMAIL],
    );
    const memberId = existing.rows[0]?.id;
    if (memberId === undefined || existing.rows[0]?.wanted !== "0") return 0;
    for (const [index, item] of REVIEW_WANTED.entries()) {
      await db.query(
        `insert into public.wanted_request
           (requester_id, category_id, title, description, budget_minor, urgent,
            expires_at, created_at, updated_at)
         select $1, c.id, $3, $4, $5, $6, t.at + interval '60 days', t.at, t.at
           from public.category c,
                (select app.app_now() - make_interval(hours => $7) as at) t
          where c.key = $2::public.category_key`,
        [
          memberId,
          item.category,
          item.title,
          `طلب تجريبي للمراجعة المحلية، لا يمثّل حاجة حقيقية.\n${item.detail}`,
          item.budgetMinor,
          item.urgent,
          index * 5,
        ],
      );
    }
    return REVIEW_WANTED.length;
  } finally {
    await db.end();
  }
}

/**
 * Task 4.7, owner item j: a generated avatar for the review member (a fake picture, no person),
 * with its public copies, as avatar.publish would leave them. Owner review of 6.1 (item 1): when
 * the member has one already, its public files are fetched for real; a missing one makes every
 * file again under the same keys (the rows follow). Returns "added", "repaired", "present", or
 * "none" when the member does not exist yet.
 */
export type ReviewAvatarResult = "added" | "repaired" | "present" | "none";

const REVIEW_AVATAR_PUBLIC = ["w150", "w600", "w1200"] as const;

async function reviewAvatarFiles(stack: ReviewStack) {
  const [{ default: sharp }, { processImage }, { createMediaStorage }] = await Promise.all([
    import("sharp"),
    import("../apps/worker/src/media/process.ts"),
    import("../apps/worker/src/media/storage.ts"),
  ]);
  const storage = createMediaStorage(
    { url: stack.apiUrl, secretKey: stack.secretKey },
    new AbortController().signal,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#EAF2EE"/><circle cx="300" cy="240" r="120" fill="#0B3B2D"/><rect x="120" y="390" width="360" height="210" rx="180" fill="#C59B27"/></svg>`;
  const source = await sharp(Buffer.from(svg)).png().toBuffer();
  const files = await processImage({
    bytes: source,
    declaredMime: "image/png",
  });
  return {
    source,
    files,
    async upload(mediaId: string) {
      for (const file of files) {
        const key = `${mediaId}/${file.variant}.webp`;
        await storage.upload("media-private", key, file.data, "image/webp");
        if (file.variant !== "master")
          await storage.upload("media-public", key, file.data, "image/webp");
      }
    },
  };
}

/** True when every public copy of the avatar answers 200 from Storage's public address. */
export async function reviewAvatarPresent(
  stack: ReviewStack,
  mediaId: string,
  deps: ReviewDeps = realDeps,
): Promise<boolean> {
  for (const variant of REVIEW_AVATAR_PUBLIC) {
    const url = `${stack.apiUrl.replace(/\/+$/, "")}/storage/v1/object/public/media-public/${mediaId}/${variant}.webp`;
    const response = await deps.fetch(url, { method: "HEAD" });
    if (!response.ok) return false;
  }
  return true;
}

export async function seedReviewAvatar(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<ReviewAvatarResult> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    const existing = await db.query<{ id: string; avatar: string | null }>(
      `select u.id::text as id, p.avatar_id::text as avatar
         from auth.users u join public.profile p on p.id = u.id
        where u.email = $1`,
      [REVIEW_SELLER_EMAIL],
    );
    const memberId = existing.rows[0]?.id;
    if (memberId === undefined) return "none";
    const current = existing.rows[0]?.avatar ?? null;
    if (current !== null) {
      if (await reviewAvatarPresent(stack, current, deps)) return "present";
      const made = await reviewAvatarFiles(stack);
      await made.upload(current);
      for (const file of made.files) {
        await db.query(
          `update public.media_derivative
              set bytes = $3, sha256 = decode($4, 'hex'), width = $5, height = $6
            where media_id = $1 and variant = $2`,
          [current, file.variant, file.data.length, file.sha256, file.width, file.height],
        );
      }
      return "repaired";
    }

    const made = await reviewAvatarFiles(stack);
    const { source, files } = made;
    const mediaId = randomUUID();
    await made.upload(mediaId);
    await db.query("begin");
    try {
      await db.query(
        `insert into public.media_asset
           (id, owner_id, purpose, quarantine_key, status, bytes, mime, width, height,
            checksum_sha256, upload_expires_at, processed_at, raw_removed_at)
         values ($1, $2, 'avatar', $3, 'ready', $4, 'image/png', 600, 600,
                 sha256($5::bytea), app.app_now(), app.app_now(), app.app_now())`,
        [mediaId, memberId, randomBytes(16).toString("hex"), source.length, source],
      );
      for (const file of files) {
        for (const visibility of file.variant === "master" ? ["private"] : ["private", "public"]) {
          await db.query(
            `insert into public.media_derivative
               (media_id, variant, visibility, bucket, object_key, bytes, sha256, width, height)
             values ($1, $2, $3, $4, $5, $6, decode($7, 'hex'), $8, $9)`,
            [
              mediaId,
              file.variant,
              visibility,
              visibility === "private" ? "media-private" : "media-public",
              `${mediaId}/${file.variant}.webp`,
              file.data.length,
              file.sha256,
              file.width,
              file.height,
            ],
          );
        }
      }
      await db.query(
        "update public.profile set avatar_id = $2, version = version + 1 where id = $1",
        [memberId, mediaId],
      );
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
    return "added";
  } finally {
    await db.end();
  }
}

export const REVIEW_BUYER_EMAIL = "review-buyer@souqjamia1.test";
export const REVIEW_BUYER_NAME = "مشتري مراجعة تجريبي";

/**
 * Task 5.1, owner item j: the review buyer (since m2 the owner's sign-in for the local review) and
 * its conversation on the first review listing, so the owner is its buyer (task 6.2 corrected
 * this comment and the message: the owner was a third party only before m2). Written as
 * postgres with its two member rows, as app.start_conversation would leave it. Returns the
 * conversation and whether it was added now, or null when the listings are not there yet.
 */
export async function seedReviewConversation(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<{ id: string; added: boolean } | null> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    const listing = await db.query<{ id: string; seller: string; title: string; price: number }>(
      `select l.id::text as id, l.seller_id::text as seller, l.title, l.price_minor as price
         from public.listing l join auth.users u on u.id = l.seller_id
        where u.email = $1 and l.status = 'active'
        order by l.created_at, l.id limit 1`,
      [REVIEW_SELLER_EMAIL],
    );
    const context = listing.rows[0];
    if (context === undefined) return null;
    const buyer = await db.query<{ id: string }>(
      "select id::text as id from auth.users where email = $1",
      [REVIEW_BUYER_EMAIL],
    );
    let buyerId = buyer.rows[0]?.id;
    if (buyerId !== undefined) {
      const existing = await db.query<{ id: string }>(
        // The first one, always the same (owner review of task wa: without an order Postgres could
        // return another, which then took the long thread's messages).
        "select id::text as id from public.conversation where buyer_id = $1 order by created_at, id limit 1",
        [buyerId],
      );
      const found = existing.rows[0];
      if (found !== undefined) return { id: found.id, added: false };
    } else {
      const versions = await db.query<{ terms: string; privacy: string }>(
        `select app.current_policy_version('terms') as terms,
                app.current_policy_version('privacy') as privacy`,
      );
      const created = await deps.fetch(`${stack.apiUrl}/auth/v1/admin/users`, {
        method: "POST",
        headers: { apikey: stack.secretKey, "content-type": "application/json" },
        body: JSON.stringify({
          email: REVIEW_BUYER_EMAIL,
          password: randomBytes(24).toString("base64url"),
          email_confirm: true,
          user_metadata: {
            display_name: REVIEW_BUYER_NAME,
            terms_version: versions.rows[0]?.terms,
            privacy_version: versions.rows[0]?.privacy,
          },
        }),
      });
      if (!created.ok)
        throw new Error(`Auth admin API refused the review buyer (${String(created.status)}).`);
      buyerId = ((await created.json()) as { id: string }).id;
    }
    await db.query("begin");
    try {
      const conversation = await db.query<{ id: string }>(
        `insert into public.conversation (listing_id, buyer_id, seller_id, context_snapshot)
         values ($1, $2, $3, jsonb_build_object('title', $4::text, 'price_minor', $5::integer,
                 'is_negotiable', true, 'thumbnail_media_id', null))
         returning id::text as id`,
        [context.id, buyerId, context.seller, context.title, context.price],
      );
      const id = conversation.rows[0]?.id;
      if (id === undefined) throw new Error("no review conversation inserted");
      await db.query(
        "insert into public.conversation_member (conversation_id, user_id) values ($1, $2), ($1, $3)",
        [id, buyerId, context.seller],
      );
      await db.query("commit");
      return { id, added: true };
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  } finally {
    await db.end();
  }
}

/** Task 5.2: the fake messages of the review conversation, from both fake members. */
export const REVIEW_MESSAGES = ["رسالة تجريبية 1", "رسالة تجريبية 2"] as const;

/**
 * Task 5.2: two fake messages in the review conversation, one from each party: the review buyer
 * (the owner's sign-in since m2) and the review seller. Written as postgres with last_seq, as
 * app.send_message would leave it. Returns how many were added: 0 when it has messages already.
 */
export async function seedReviewMessages(
  stack: ReviewStack,
  conversationId: string,
  deps: ReviewDeps = realDeps,
): Promise<number> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    await db.query("begin");
    try {
      const conversation = await db.query<{ buyer: string; seller: string; last: string }>(
        `select buyer_id::text as buyer, seller_id::text as seller, last_seq::text as last
           from public.conversation where id = $1 for update`,
        [conversationId],
      );
      const row = conversation.rows[0];
      if (row === undefined || row.last !== "0") {
        await db.query("rollback");
        return 0;
      }
      const senders = [row.buyer, row.seller];
      for (const [index, body] of REVIEW_MESSAGES.entries()) {
        await db.query(
          `insert into public.message (conversation_id, message_seq, sender_id, type, body,
                                      client_message_id)
           values ($1, $2, $3, 'text', $4, gen_random_uuid())`,
          [conversationId, index + 1, senders[index % 2], body],
        );
      }
      await db.query(
        "update public.conversation set last_seq = $2, last_activity_at = now() where id = $1",
        [conversationId, REVIEW_MESSAGES.length],
      );
      await db.query("commit");
      return REVIEW_MESSAGES.length;
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  } finally {
    await db.end();
  }
}

/** Owner, m2 review item 12: a portrait and a landscape photo, newest in the market. */
export const REVIEW_SHAPES: readonly (ReviewListing & { width: number; height: number })[] = [
  {
    title: "لوحة جدارية طولية تجريبية",
    detail: "صورتها طولية، لمراجعة البطاقات.",
    category: "room_furniture",
    condition: "good",
    priceMinor: 12_000,
    negotiable: true,
    width: 600,
    height: 1000,
  },
  {
    title: "شاشة عريضة تجريبية",
    detail: "صورتها عرضية، لمراجعة البطاقات.",
    category: "electronics",
    condition: "like_new",
    priceMinor: 70_000,
    negotiable: true,
    width: 1600,
    height: 600,
  },
];

/** At least this many messages in the review conversation, and conversations for the buyer. */
export const REVIEW_LONG_THREAD = 42;
export const REVIEW_BUYER_CONVERSATIONS = 15;

function reviewMessage(seq: number): string {
  const lines = [
    "السلام عليكم، هل الغرض ما زال متاحاً؟",
    "نعم متاح، تفضل.",
    "كم آخر سعر؟ وهل فيه أي عيب يجب أن أعرفه قبل أن نتفق؟",
    "السعر قابل للتفاوض قليلاً، ولا عيوب ظاهرة.",
    "ممتاز، متى يناسبك اللقاء؟",
    "بعد العصر في أي يوم من أيام الأسبوع.",
  ];
  return `${lines[(seq - 1) % lines.length] ?? ""} (رسالة تجريبية ${String(seq)})`;
}

/** Messages seq from+1..to, alternating buyer and seller, a few minutes apart. */
async function appendMessages(
  db: Db,
  conversationId: string,
  senders: readonly [string, string],
  from: number,
  to: number,
): Promise<void> {
  for (let seq = from + 1; seq <= to; seq += 1) {
    await db.query(
      `insert into public.message (conversation_id, message_seq, sender_id, type, body,
                                  client_message_id, created_at)
       values ($1, $2, $3, 'text', $4, gen_random_uuid(),
               app.app_now() - make_interval(mins => $5))`,
      [conversationId, seq, senders[seq % 2], reviewMessage(seq), (to - seq) * 7],
    );
  }
  await db.query(
    "update public.conversation set last_seq = $2, last_activity_at = app.app_now() where id = $1",
    [conversationId, to],
  );
}

/**
 * Owner, m2 review item 12: the data that hid the layout faults: the two photo shapes, a long
 * conversation (REVIEW_LONG_THREAD messages) and REVIEW_BUYER_CONVERSATIONS conversations for the
 * review buyer, each on its own review listing with two messages. Adds only what is missing;
 * returns what it added.
 */
export async function seedReviewLoad(
  stack: ReviewStack,
  conversationId: string,
  deps: ReviewDeps = realDeps,
): Promise<{ listings: number; messages: number; conversations: number }> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    const people = await db.query<{ seller: string; buyer: string }>(
      `select (select id::text from auth.users where email = $1) as seller,
              (select id::text from auth.users where email = $2) as buyer`,
      [REVIEW_SELLER_EMAIL, REVIEW_BUYER_EMAIL],
    );
    const sellerId = people.rows[0]?.seller;
    const buyerId = people.rows[0]?.buyer;
    if (sellerId === undefined || buyerId === undefined)
      throw new Error("أعضاء المراجعة غير موجودين بعد.");

    let listings = 0;
    const shapes: ReviewListing[] = [];
    for (const shape of REVIEW_SHAPES) {
      const found = await db.query(
        "select 1 from public.listing where seller_id = $1 and title = $2",
        [sellerId, shape.title],
      );
      if (found.rows.length === 0) shapes.push(shape);
    }
    if (shapes.length > 0) {
      const tools = await loadTools(stack);
      for (const shape of REVIEW_SHAPES.filter((item) => shapes.includes(item))) {
        const category = await db.query<{ id: string }>(
          "select id::text as id from public.category where key = $1::public.category_key",
          [shape.category],
        );
        const [background, mark] = PALETTE[shape.category];
        await insertReviewListing(db, tools, {
          sellerId,
          categoryId: category.rows[0]?.id,
          item: shape,
          svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${String(shape.width)}" height="${String(shape.height)}"><rect width="${String(shape.width)}" height="${String(shape.height)}" fill="${background}"/><rect x="10%" y="10%" width="80%" height="80%" rx="24" fill="none" stroke="${mark}" stroke-width="16"/></svg>`,
          width: shape.width,
          height: shape.height,
          hoursAgo: 0,
        });
        listings += 1;
      }
    }

    let messages = 0;
    await db.query("begin");
    try {
      const thread = await db.query<{ buyer: string; seller: string; last: string }>(
        `select buyer_id::text as buyer, seller_id::text as seller, last_seq::text as last
           from public.conversation where id = $1 for update`,
        [conversationId],
      );
      const row = thread.rows[0];
      const last = Number(row?.last ?? REVIEW_LONG_THREAD);
      if (row !== undefined && last < REVIEW_LONG_THREAD) {
        await appendMessages(db, conversationId, [row.seller, row.buyer], last, REVIEW_LONG_THREAD);
        messages = REVIEW_LONG_THREAD - last;
      }
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }

    let conversations = 0;
    const count = await db.query<{ n: string }>(
      "select count(*)::text as n from public.conversation where buyer_id = $1",
      [buyerId],
    );
    const missing = REVIEW_BUYER_CONVERSATIONS - Number(count.rows[0]?.n ?? 0);
    if (missing > 0) {
      const free = await db.query<{ id: string; title: string; price: number }>(
        `select l.id::text as id, l.title, l.price_minor as price
           from public.listing l
          where l.seller_id = $1 and l.status = 'active'
            and not exists (select 1 from public.conversation c
                             where c.listing_id = l.id and c.buyer_id = $2)
          order by l.created_at desc, l.id
          limit $3`,
        [sellerId, buyerId, missing],
      );
      for (const listing of free.rows) {
        await db.query("begin");
        try {
          const created = await db.query<{ id: string }>(
            `insert into public.conversation (listing_id, buyer_id, seller_id, context_snapshot)
             values ($1, $2, $3, jsonb_build_object('title', $4::text, 'price_minor',
                     $5::integer, 'is_negotiable', true, 'thumbnail_media_id', null))
             returning id::text as id`,
            [listing.id, buyerId, sellerId, listing.title, listing.price],
          );
          const id = created.rows[0]?.id;
          if (id === undefined) throw new Error("no review conversation inserted");
          await db.query(
            `insert into public.conversation_member (conversation_id, user_id)
             values ($1, $2), ($1, $3)`,
            [id, buyerId, sellerId],
          );
          await appendMessages(db, id, [sellerId, buyerId], 0, 2);
          await db.query("commit");
          conversations += 1;
        } catch (error) {
          await db.query("rollback");
          throw error;
        }
      }
    }
    return { listings, messages, conversations };
  } finally {
    await db.end();
  }
}

/**
 * DEC105 (task wa, owner's request): the fake seller's WhatsApp number for the review. The number
 * is +999..., a country code no country has, so the button never reaches a real person; written
 * as postgres (the API would refuse it, DEC105 d). `enabled` switches the button for the shots
 * with and without it. Also the conversation the owner sees before the seller replies: one message
 * of the review buyer on a review listing without a conversation yet (DEC105 b). Returns that
 * conversation's id, or null when every review listing already has one of the buyer's.
 */
export const REVIEW_WHATSAPP_E164 = "+99900000000";

export async function seedReviewWhatsApp(
  stack: ReviewStack,
  enabled: boolean,
  deps: ReviewDeps = realDeps,
): Promise<string | null> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    const people = await db.query<{ seller: string; buyer: string }>(
      `select (select id::text from auth.users where email = $1) as seller,
              (select id::text from auth.users where email = $2) as buyer`,
      [REVIEW_SELLER_EMAIL, REVIEW_BUYER_EMAIL],
    );
    const sellerId = people.rows[0]?.seller;
    const buyerId = people.rows[0]?.buyer;
    if (sellerId === undefined || buyerId === undefined)
      throw new Error("أعضاء المراجعة غير موجودين بعد.");
    await db.query(
      `insert into public.member_whatsapp (user_id, country, e164, enabled)
       values ($1, 'SA', $2, $3)
       on conflict (user_id) do update
         set enabled = excluded.enabled, version = public.member_whatsapp.version + 1,
             updated_at = app.app_now()
         where public.member_whatsapp.enabled is distinct from excluded.enabled`,
      [sellerId, REVIEW_WHATSAPP_E164, enabled],
    );
    const waiting = await db.query<{ id: string }>(
      `select c.id::text as id from public.conversation c
        where c.buyer_id = $1 and c.seller_id = $2 and c.listing_id is not null
          and c.last_seq > 0
          and not exists (select 1 from public.message m
                           where m.conversation_id = c.id and m.sender_id = $2)
        order by c.created_at, c.id limit 1`,
      [buyerId, sellerId],
    );
    if (waiting.rows[0] !== undefined) return waiting.rows[0].id;
    const free = await db.query<{ id: string; title: string; price: number }>(
      `select l.id::text as id, l.title, l.price_minor as price
         from public.listing l
        where l.seller_id = $1 and l.status = 'active'
          and not exists (select 1 from public.conversation c
                           where c.listing_id = l.id and c.buyer_id = $2)
        order by l.created_at, l.id
        limit 1`,
      [sellerId, buyerId],
    );
    const listing = free.rows[0];
    if (listing === undefined) return null;
    await db.query("begin");
    try {
      const created = await db.query<{ id: string }>(
        `insert into public.conversation (listing_id, buyer_id, seller_id, context_snapshot)
         values ($1, $2, $3, jsonb_build_object('title', $4::text, 'price_minor',
                 $5::integer, 'is_negotiable', true, 'thumbnail_media_id', null))
         returning id::text as id`,
        [listing.id, buyerId, sellerId, listing.title, listing.price],
      );
      const id = created.rows[0]?.id;
      if (id === undefined) throw new Error("no review conversation inserted");
      await db.query(
        `insert into public.conversation_member (conversation_id, user_id)
         values ($1, $2), ($1, $3)`,
        [id, buyerId, sellerId],
      );
      // One message, the buyer's (appendMessages: seq 1 is the second sender).
      await appendMessages(db, id, [sellerId, buyerId], 0, 1);
      await db.query("commit");
      return id;
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  } finally {
    await db.end();
  }
}

/** Task 6.1: the four deal states the owner reviews, on four of the review buyer's conversations. */
export const REVIEW_DEAL_STATES = ["pending", "completed", "cancelled", "expired"] as const;

/**
 * Task 6.1 (owner's request): one deal in each state on the review buyer's conversations, the
 * fake review seller as the seller and the review buyer (the owner's account) as the buyer: a
 * pending one the owner can confirm or cancel, a completed one (its listing sold), one cancelled
 * by the buyer, and one whose seven days passed (cancelled with timeout by app.expire_deals, as
 * deal.expire would). Written as postgres with each deal's card message, as app.create_deal would
 * leave it. Adds nothing when the buyer already has deals; returns how many it added.
 */
export async function seedReviewDeals(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<number> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    const people = await db.query<{ seller: string; buyer: string }>(
      `select (select id::text from auth.users where email = $1) as seller,
              (select id::text from auth.users where email = $2) as buyer`,
      [REVIEW_SELLER_EMAIL, REVIEW_BUYER_EMAIL],
    );
    const sellerId = people.rows[0]?.seller;
    const buyerId = people.rows[0]?.buyer;
    if (sellerId === undefined || buyerId === undefined) return 0;
    const existing = await db.query<{ n: string }>(
      "select count(*)::text as n from public.deal where buyer_id = $1",
      [buyerId],
    );
    if (Number(existing.rows[0]?.n ?? 0) > 0) return 0;
    const conversations = await db.query<{ id: string; listing: string }>(
      `select c.id::text as id, c.listing_id::text as listing
         from public.conversation c join public.listing l on l.id = c.listing_id
        where c.buyer_id = $1 and c.seller_id = $2 and l.status = 'active'
        order by c.created_at desc, c.id
        limit $3`,
      [buyerId, sellerId, REVIEW_DEAL_STATES.length],
    );
    let added = 0;
    for (const [index, state] of REVIEW_DEAL_STATES.entries()) {
      const conversation = conversations.rows[index];
      if (conversation === undefined) break;
      await db.query("begin");
      try {
        const seq = await db.query<{ seq: string }>(
          `update public.conversation set last_seq = last_seq + 1, last_activity_at = now()
            where id = $1 returning last_seq::text as seq`,
          [conversation.id],
        );
        // The expired one was recorded eight days ago; the others two hours ago.
        const created = new Date(
          Date.now() - (state === "expired" ? 8 * 86_400_000 : 2 * 3_600_000),
        ).toISOString();
        const message = await db.query<{ id: string }>(
          `insert into public.message (conversation_id, message_seq, sender_id, type,
                                       client_message_id, created_at)
           values ($1, $2, $3, 'deal', gen_random_uuid(), $4) returning id::text as id`,
          [conversation.id, seq.rows[0]?.seq, sellerId, created],
        );
        const deal = await db.query<{ id: string }>(
          `insert into public.deal (conversation_id, message_id, listing_id, seller_id, buyer_id,
                                    seller_confirmed_at, expires_at, created_at)
           values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '7 days', $6)
           returning id::text as id`,
          [conversation.id, message.rows[0]?.id, conversation.listing, sellerId, buyerId, created],
        );
        const dealId = deal.rows[0]?.id;
        if (state === "completed") {
          await db.query(
            `update public.deal
                set status = 'completed', buyer_confirmed_at = now(), completed_at = now(),
                    version = version + 1
              where id = $1`,
            [dealId],
          );
          await db.query(
            `update public.listing
                set status = 'sold', sold_at = now(), version = version + 1, updated_at = now()
              where id = $1`,
            [conversation.listing],
          );
        } else if (state === "cancelled") {
          await db.query(
            `update public.deal
                set status = 'cancelled', cancel_reason = 'by_buyer', cancelled_at = now(),
                    version = version + 1
              where id = $1`,
            [dealId],
          );
        }
        await db.query("commit");
        added += 1;
      } catch (error) {
        await db.query("rollback");
        throw error;
      }
    }
    // DEC106 g: the expired one written as deal.expire writes it.
    await db.query("select app.expire_deals(100)");
    return added;
  } finally {
    await db.end();
  }
}

/** Task 6.2: the fake members who reviewed the review seller (DEC108 d: one is deleted later). */
export const REVIEW_AUTHORS = [
  { email: "review-author@souqjamia1.test", name: "عضو مقيّم تجريبي", deleted: false },
  { email: "review-former@souqjamia1.test", name: "عضو سابق تجريبي", deleted: true },
] as const;

/** Task 6.2: the fake review texts (plain text, DEC108 e). */
export const REVIEW_COMMENTS = {
  waiting: "تعامل ممتاز والتزام بالموعد. (تقييم تجريبي)",
  shown: "السلعة كما في الوصف. (تقييم تجريبي)",
  shownBack: "مشترٍ واضح ومحترم. (تقييم تجريبي)",
  former: "وصلت في الموعد. (تقييم تجريبي من حساب حُذف لاحقاً)",
} as const;

/** A fake member through the Auth admin API (local only), or the existing one; returns its id. */
async function fakeMember(
  stack: ReviewStack,
  db: Pick<pg.Client, "query">,
  email: string,
  name: string,
  deps: ReviewDeps,
): Promise<string> {
  const found = await db.query<{ id: string }>(
    "select id::text as id from auth.users where email = $1",
    [email],
  );
  const existing = found.rows[0]?.id;
  if (existing !== undefined) return existing;
  const versions = await db.query<{ terms: string; privacy: string }>(
    `select app.current_policy_version('terms') as terms,
            app.current_policy_version('privacy') as privacy`,
  );
  const created = await deps.fetch(`${stack.apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: stack.secretKey, "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password: randomBytes(24).toString("base64url"),
      email_confirm: true,
      user_metadata: {
        display_name: name,
        terms_version: versions.rows[0]?.terms,
        privacy_version: versions.rows[0]?.privacy,
      },
    }),
  });
  if (!created.ok)
    throw new Error(`Auth admin API refused a review author (${String(created.status)}).`);
  return ((await created.json()) as { id: string }).id;
}

export interface SeededReviews {
  /** The seller's review of the owner on the completed deal, waiting for the owner (DEC108 a). */
  waiting: number;
  /** Reviews shown on the seller's profile (both parties reviewed). */
  shown: number;
  /** The shown review whose author's account was deleted afterwards («عضو سابق», DEC108 d). */
  former: number;
}

/**
 * Task 6.2 (owner's request): reviews the owner checks.
 *  - a hidden review waiting for the other party: the fake seller reviewed the owner's completed
 *    deal; the owner sees «وصلك تقييم» without its content until reviewing (DEC108 a);
 *  - a shown review: a completed deal of the seller with a fake member, both reviewed;
 *  - a deleted author: the same with a second fake member whose account is deleted afterwards
 *    («عضو سابق», still in the average, DEC108 d).
 * Written as postgres, deals and messages as app.create_deal and app.confirm_deal leave them and
 * reviews as app.create_review does (with its in-app notification). Adds nothing when the seller
 * already has a review written or received.
 */
export async function seedReviewReviews(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<SeededReviews> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const none: SeededReviews = { waiting: 0, shown: 0, former: 0 };
  const db = await deps.connect(stack.dbUrl);
  try {
    const people = await db.query<{ seller: string | null; buyer: string | null }>(
      `select (select id::text from auth.users where email = $1) as seller,
              (select id::text from auth.users where email = $2) as buyer`,
      [REVIEW_SELLER_EMAIL, REVIEW_BUYER_EMAIL],
    );
    const sellerId = people.rows[0]?.seller ?? null;
    const buyerId = people.rows[0]?.buyer ?? null;
    if (sellerId === null || buyerId === null) return none;
    const existing = await db.query<{ n: string }>(
      "select count(*)::text as n from public.review where author_id = $1 or subject_id = $1",
      [sellerId],
    );
    if (Number(existing.rows[0]?.n ?? 0) > 0) return none;

    const result: SeededReviews = { ...none };
    // 1. The owner's completed deal: the seller's review waits for the owner's.
    const ownDeal = await db.query<{ id: string }>(
      `select id::text as id from public.deal
        where seller_id = $1 and buyer_id = $2 and status = 'completed'
        order by completed_at desc limit 1`,
      [sellerId, buyerId],
    );
    const ownDealId = ownDeal.rows[0]?.id;
    if (ownDealId !== undefined) {
      await insertReview(db, ownDealId, sellerId, buyerId, "buyer", 5, REVIEW_COMMENTS.waiting);
      result.waiting = 1;
    }

    // 2 and 3. Completed deals with two fake members, both reviewed (shown at once).
    for (const author of REVIEW_AUTHORS) {
      const authorId = await fakeMember(stack, db, author.email, author.name, deps);
      const listing = await db.query<{ id: string; title: string; price: number }>(
        `select id::text as id, title, price_minor as price from public.listing
          where seller_id = $1 and status = 'active'
            and not exists (select 1 from public.deal d where d.listing_id = listing.id)
          order by created_at desc, id limit 1`,
        [sellerId],
      );
      const context = listing.rows[0];
      if (context === undefined) break;
      await db.query("begin");
      try {
        const conversation = await db.query<{ id: string }>(
          `insert into public.conversation (listing_id, buyer_id, seller_id, context_snapshot,
                                            last_seq, last_activity_at)
           values ($1, $2, $3, jsonb_build_object('title', $4::text, 'price_minor', $5::integer,
                   'is_negotiable', true, 'thumbnail_media_id', null), 1, now())
           returning id::text as id`,
          [context.id, authorId, sellerId, context.title, context.price],
        );
        const conversationId = conversation.rows[0]?.id;
        await db.query(
          "insert into public.conversation_member (conversation_id, user_id) values ($1, $2), ($1, $3)",
          [conversationId, authorId, sellerId],
        );
        const message = await db.query<{ id: string }>(
          `insert into public.message (conversation_id, message_seq, sender_id, type,
                                       client_message_id)
           values ($1, 1, $2, 'deal', gen_random_uuid()) returning id::text as id`,
          [conversationId, sellerId],
        );
        const deal = await db.query<{ id: string }>(
          `insert into public.deal (conversation_id, message_id, listing_id, seller_id, buyer_id,
                                    seller_confirmed_at, expires_at, created_at)
           values ($1, $2, $3, $4, $5, now(), now() + interval '7 days', now())
           returning id::text as id`,
          [conversationId, message.rows[0]?.id, context.id, sellerId, authorId],
        );
        const dealId = deal.rows[0]?.id;
        if (dealId === undefined) throw new Error("no review deal inserted");
        await db.query(
          `update public.deal
              set status = 'completed', buyer_confirmed_at = now(), completed_at = now(),
                  version = version + 1
            where id = $1`,
          [dealId],
        );
        await db.query(
          `update public.listing
              set status = 'sold', sold_at = now(), version = version + 1, updated_at = now()
            where id = $1`,
          [context.id],
        );
        await insertReview(
          db,
          dealId,
          authorId,
          sellerId,
          "seller",
          author.deleted ? 4 : 5,
          author.deleted ? REVIEW_COMMENTS.former : REVIEW_COMMENTS.shown,
        );
        await insertReview(db, dealId, sellerId, authorId, "buyer", 5, REVIEW_COMMENTS.shownBack);
        if (author.deleted) {
          // DEC108 d: the author's account is deleted afterwards (as task 8.1's purge leaves it).
          await db.query(
            "update public.account_control set deletion_requested_at = now() where user_id = $1",
            [authorId],
          );
          await db.query("update public.profile set deleted_at = now() where id = $1", [authorId]);
          result.former = 1;
        } else {
          result.shown += 1;
        }
        await db.query("commit");
      } catch (error) {
        await db.query("rollback");
        throw error;
      }
    }
    return result;
  } finally {
    await db.end();
  }
}

/** One review as app.create_review writes it, with its review.received notification. */
async function insertReview(
  db: Pick<pg.Client, "query">,
  dealId: string,
  authorId: string,
  subjectId: string,
  role: "seller" | "buyer",
  rating: number,
  comment: string,
): Promise<void> {
  const review = await db.query<{ id: string }>(
    `insert into public.review (deal_id, author_id, subject_id, subject_role, rating, comment)
     values ($1, $2, $3, $4, $5, $6) returning id::text as id`,
    [dealId, authorId, subjectId, role, rating, comment],
  );
  const id = review.rows[0]?.id;
  await db.query("select app.notify($1, 'review.received', 'deal', $2, $3)", [
    subjectId,
    dealId,
    `review.received:${String(id)}`,
  ]);
}

/**
 * Owner review of 6.1 (item 4): the thread is ordered by message_seq (chapter 07), and the site
 * allocates it under the conversation's lock with the time of the write, so seq and time agree.
 * The review data wrote messages with made-up past times (the deal eight days back, the m2 load
 * messages after it), so a card dated 4 December sat between messages of 12 and 11 December.
 * This step re-dates the review conversations' messages along their seq: a deal message keeps its
 * time (its deal row is dated with it), earlier messages come 7 minutes apart before it, later
 * ones after it, never past now. Without a deal the last message is the anchor. It changes
 * nothing when the times already follow the seq. Returns how many messages it re-dated.
 */
export async function orderReviewTimes(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<number> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    await db.query("begin");
    try {
      // Local review data only: the message guard refuses any update (a message never changes).
      await db.query("set local session_replication_role = replica");
      const changed = await db.query(
        `with review as (
           select id from auth.users where email in ($1, $2)
         ), conv as (
           select c.id from public.conversation c
            where c.buyer_id in (select id from review) or c.seller_id in (select id from review)
         ), anchor as (
           select distinct on (m.conversation_id)
                  m.conversation_id, m.message_seq as seq, m.created_at as at
             from public.message m
            where m.conversation_id in (select id from conv)
            order by m.conversation_id, (m.type = 'deal') desc,
                     case when m.type = 'deal' then m.message_seq end asc,
                     m.message_seq desc
         ), step as (
           select a.conversation_id, a.seq, a.at,
                  least(interval '7 minutes',
                        (now() - a.at) / (1 + (select count(*) from public.message m
                                                where m.conversation_id = a.conversation_id
                                                  and m.message_seq > a.seq))) as after_step
             from anchor a
         ), wanted as (
           select m.id,
                  case when m.message_seq <= s.seq
                       then s.at - (s.seq - m.message_seq) * interval '7 minutes'
                       else s.at + (m.message_seq - s.seq) * s.after_step end as at
             from public.message m join step s on s.conversation_id = m.conversation_id
         )
         update public.message m set created_at = w.at
           from wanted w
          where w.id = m.id and m.created_at is distinct from w.at
         returning m.conversation_id`,
        [REVIEW_SELLER_EMAIL, REVIEW_BUYER_EMAIL],
      );
      await db.query(
        `update public.conversation c
            set created_at = least(c.created_at, x.first_at), last_activity_at = x.last_at
           from (select conversation_id, min(created_at) as first_at, max(created_at) as last_at
                   from public.message group by conversation_id) x
          where x.conversation_id = c.id and c.id = any($1::uuid[])`,
        [[...new Set(changed.rows.map((row: { conversation_id: string }) => row.conversation_id))]],
      );
      await db.query("commit");
      return changed.rowCount ?? 0;
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  } finally {
    await db.end();
  }
}

/**
 * Owner, m2 review: a new random password for the review buyer, for the owner's local review.
 * Local only (assertReviewTarget), set through the Auth admin API, returned to the caller and
 * never written to a file or a log; the main block prints it on the terminal at the end of
 * pnpm review:listings. pnpm review:shots sets another one each run.
 */
export async function setReviewBuyerPassword(
  stack: ReviewStack,
  password: string,
  deps: ReviewDeps = realDeps,
): Promise<void> {
  await setReviewPassword(stack, REVIEW_BUYER_EMAIL, password, deps);
}

/** The same for one of the script's own review accounts (task 7.4: /restricted's shots). */
export async function setReviewPassword(
  stack: ReviewStack,
  email: string,
  password: string,
  deps: ReviewDeps = realDeps,
): Promise<void> {
  if (!/^review-[a-z0-9-]+@souqjamia1\.test$/.test(email))
    throw new Error("كلمة المرور تُعيَّن لحسابات المراجعة فقط.");
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  let userId: string | undefined;
  try {
    const user = await db.query<{ id: string }>(
      "select id::text as id from auth.users where email = $1",
      [email],
    );
    userId = user.rows[0]?.id;
  } finally {
    await db.end();
  }
  if (userId === undefined) throw new Error("حساب المراجعة غير موجود.");
  const response = await deps.fetch(`${stack.apiUrl}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: { apikey: stack.secretKey, "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) throw new Error(`تعذّر تعيين كلمة مرور المراجعة (${String(response.status)}).`);
}

if (import.meta.main) {
  try {
    const { readLocalStack } = await import("./local-supabase.ts");
    const stack = readLocalStack();
    const added = await seedReviewListings(stack);
    console.log(
      added === 0
        ? `إعلانات المراجعة موجودة من قبل (${REVIEW_SELLER_EMAIL})، فلم يُضف شيء.`
        : `أُضيف ${String(added)} إعلاناً تجريبياً للبائع «${REVIEW_SELLER_NAME}». افتح http://localhost:3000/market`,
    );
    const wanted = await seedReviewWanted(stack);
    console.log(
      wanted === 0
        ? "طلبات الشراء التجريبية موجودة من قبل، فلم يُضف شيء."
        : `أُضيف ${String(wanted)} طلب شراء تجريبياً. افتح http://localhost:3000/wanted`,
    );
    const avatar = await seedReviewAvatar(stack);
    console.log(
      {
        none: "لم تُضف الصورة الشخصية: عضو المراجعة غير موجود.",
        present: "الصورة الشخصية لعضو المراجعة موجودة من قبل وملفاتها موجودة، فلم يُضف شيء.",
        repaired: "ملفات الصورة الشخصية لعضو المراجعة كانت مفقودة، فأُعيد رفعها.",
        added: "أُضيفت صورة شخصية تجريبية لعضو المراجعة. افتح ملفه العام من صفحة أي إعلان له.",
      }[avatar],
    );
    const conversation = await seedReviewConversation(stack);
    console.log(
      conversation === null
        ? "لم تُضف محادثة المراجعة: إعلانات المراجعة غير موجودة."
        : `${conversation.added ? "أُضيفت" : "موجودة من قبل:"} محادثة بين البائع التجريبي وحساب المراجعة، وأنت المشتري فيها. افتح http://localhost:3000/messages/${conversation.id}`,
    );
    if (conversation !== null) {
      const messages = await seedReviewMessages(stack, conversation.id);
      console.log(
        messages === 0
          ? "رسائل محادثة المراجعة موجودة من قبل، فلم يُضف شيء."
          : `أُضيفت ${String(messages)} رسالتان تجريبيتان إلى محادثة المراجعة، واحدة منك وواحدة من البائع التجريبي.`,
      );
      const load = await seedReviewLoad(stack, conversation.id);
      console.log(
        `بيانات المراجعة الكثيرة (م2): ${String(load.listings)} إعلان بصورة طولية أو عرضية، و${String(load.messages)} رسالة في محادثة المراجعة، و${String(load.conversations)} محادثة لمشتري المراجعة (${REVIEW_BUYER_EMAIL}).`,
      );
    }
    // Task 6.1: one deal in each state for the review buyer.
    if (conversation !== null) {
      const deals = await seedReviewDeals(stack);
      console.log(
        deals === 0
          ? "صفقات المراجعة موجودة من قبل، فلم يُضف شيء."
          : `أُضيفت ${String(deals)} صفقات تجريبية لحساب المراجعة (معلّقة، ومؤكدة، وملغاة، ومنتهية). افتح http://localhost:3000/account/deals`,
      );
    }
    // Task 6.2: a review waiting for the owner, shown reviews and a deleted author (DEC108).
    if (conversation !== null) {
      const reviews = await seedReviewReviews(stack);
      console.log(
        reviews.waiting + reviews.shown + reviews.former === 0
          ? "تقييمات المراجعة موجودة من قبل، فلم يُضف شيء."
          : `أُضيفت تقييمات تجريبية: ${String(reviews.waiting)} بانتظار تقييمك على صفقتك المؤكدة، و${String(reviews.shown)} ظاهر، و${String(reviews.former)} من حساب محذوف («عضو سابق»). افتح http://localhost:3000/account/deals?status=completed`,
      );
    }
    // Owner review of 6.1 (item 4): message times follow the seq in the review conversations.
    const redated = await orderReviewTimes(stack);
    if (redated > 0)
      console.log(`أُعيد تأريخ ${String(redated)} رسالة تجريبية لتتبع ترتيب المحادثة.`);
    // Owner, m2 review: the review buyer's sign-in, on this terminal only (no file, no log).
    if (conversation !== null) {
      const password = randomBytes(18).toString("base64url");
      await setReviewBuyerPassword(stack, password);
      console.log("");
      console.log(
        "حساب المراجعة (محلي فقط، تتغيّر كلمة مروره مع كل تشغيل لهذا الأمر أو لـ pnpm review:shots):",
      );
      console.log(`البريد: ${REVIEW_BUYER_EMAIL}`);
      console.log(`كلمة المرور: ${password}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

/**
 * Task 7.2 (DEC110): the review buyer's reports, one in each state the reporter sees (received,
 * in review, closed with no violation), made days ago so RL10 and the 24-hour repeat rule leave
 * the owner's own reports in pnpm dev untouched. Every row this script writes carries
 * REVIEW_REPORT_MARK as its details (never shown in «بلاغاتي»), so `present: false` removes only
 * them, the dialog's shot included, and a report the owner made stays.
 */
export const REVIEW_REPORT_MARK = "بلاغ مراجعة تجريبي من سكربت اللقطات";

export async function seedReviewReports(
  stack: ReviewStack,
  present: boolean,
  deps: ReviewDeps = realDeps,
): Promise<number> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    await db.query("begin");
    try {
      await db.query(
        `delete from public.report_evidence where report_id in
           (select id from public.report where details = $1)`,
        [REVIEW_REPORT_MARK],
      );
      await db.query("delete from public.report where details = $1", [REVIEW_REPORT_MARK]);
      if (!present) {
        await db.query("commit");
        return 0;
      }
      const targets = await db.query<{
        buyer: string | null;
        seller: string | null;
        listing: string | null;
        listing_title: string | null;
        wanted: string | null;
        wanted_title: string | null;
      }>(
        `select (select id::text from auth.users where email = $2) as buyer,
                s.id::text as seller,
                l.id::text as listing, l.title as listing_title,
                w.id::text as wanted, w.title as wanted_title
           from auth.users s
           left join lateral (select id, title from public.listing
                               where seller_id = s.id and status = 'active'
                               order by created_at, id limit 1) l on true
           left join lateral (select id, title from public.wanted_request
                               where requester_id = s.id
                               order by created_at, id limit 1) w on true
          where s.email = $1`,
        [REVIEW_SELLER_EMAIL, REVIEW_BUYER_EMAIL],
      );
      const row = targets.rows[0];
      if (row?.buyer == null || row.seller == null || row.listing == null)
        throw new Error("أعضاء المراجعة أو إعلانها غير موجودين بعد.");
      const reports: [string, string, string, string, string, number][] = [
        ["listing", row.listing, "misleading_price", row.listing_title ?? "", "received", 2],
        ["user", row.seller, "harassment", REVIEW_SELLER_NAME, "in_review", 5],
      ];
      if (row.wanted !== null)
        reports.push(["wanted", row.wanted, "spam", row.wanted_title ?? "", "dismissed", 9]);
      for (const [type, target, reason, label, status, days] of reports) {
        await db.query(
          `insert into public.report
             (reporter_id, target_type, target_id, target_user_id, reason, details, target_label,
              status, closed_at, created_at, updated_at)
           values ($1, $2::public.report_target_type, $3, $4, $5::public.report_reason, $6, $7,
                   $8::text::public.report_status,
                   case when $8::text = 'dismissed' then now() - make_interval(days => $9::integer - 1) end,
                   now() - make_interval(days => $9::integer), now() - make_interval(days => $9::integer))`,
          [row.buyer, type, target, row.seller, reason, REVIEW_REPORT_MARK, label, status, days],
        );
      }
      await db.query("commit");
      return reports.length;
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  } finally {
    await db.end();
  }
}

/**
 * Task 7.3 (DEC112, DEC113): cases for the admin queue and the case page, by fake members that
 * hold no role, so the review owner may review every one (DEC112 d: never a case the owner made
 * or that is about the owner). A message case with its thread and the reported message (the
 * evidence is a snapshot, as API073 writes it), two reports on one listing (one assigned to the
 * review owner), a case about a fake member suspended for 20 more days (the decision's 7-day option
 * is shown disabled, DEC113), and a dismissed case. Every row comes from the REVIEW_CASE_REPORTERS
 * accounts, so `present: false` removes only them; a decision the owner made on one is removed
 * with it.
 */
export const REVIEW_CASE_REPORTERS = [
  { email: "review-reporter-1@souqjamia1.test", name: "مبلّغ مراجعة تجريبي 1" },
  { email: "review-reporter-2@souqjamia1.test", name: "مبلّغ مراجعة تجريبي 2" },
  { email: "review-reporter-3@souqjamia1.test", name: "مبلّغ مراجعة تجريبي 3" },
] as const;
export const REVIEW_SUSPENDED = {
  email: "review-suspended@souqjamia1.test",
  name: "عضو موقوف تجريبي",
} as const;

export interface SeededCases {
  message: string;
  suspended: string;
  count: number;
}

export async function seedReviewCases(
  stack: ReviewStack,
  present: boolean,
  deps: ReviewDeps = realDeps,
): Promise<SeededCases | null> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    const reporters: string[] = [];
    for (const reporter of REVIEW_CASE_REPORTERS) {
      reporters.push(await fakeMember(stack, db, reporter.email, reporter.name, deps));
    }
    const suspended = await fakeMember(
      stack,
      db,
      REVIEW_SUSPENDED.email,
      REVIEW_SUSPENDED.name,
      deps,
    );
    await db.query("begin");
    try {
      const old = "select id from public.report where reporter_id = any($1::uuid[])";
      await db.query(`update public.report set moderation_action_id = null where id in (${old})`, [
        reporters,
      ]);
      await db.query(`delete from public.moderation_log where report_id in (${old})`, [reporters]);
      await db.query(`delete from public.report_evidence where report_id in (${old})`, [reporters]);
      await db.query("delete from public.report where reporter_id = any($1::uuid[])", [reporters]);
      await db.query(
        "update public.account_control set status = 'active', suspended_until = null where user_id = $1",
        [suspended],
      );
      if (!present) {
        await db.query("commit");
        return null;
      }
      const people = await db.query<{
        owner: string | null;
        seller: string | null;
        listing: string | null;
        title: string | null;
        description: string | null;
        price: number | null;
      }>(
        `select (select id::text from auth.users where email = $2) as owner,
                s.id::text as seller, l.id::text as listing, l.title, l.description,
                l.price_minor::integer as price
           from auth.users s
           left join lateral (select id, title, description, price_minor from public.listing
                               where seller_id = s.id and status = 'active'
                               order by created_at, id limit 1) l on true
          where s.email = $1`,
        [REVIEW_SELLER_EMAIL, REVIEW_BUYER_EMAIL],
      );
      const row = people.rows[0];
      if (row?.owner == null || row.seller == null || row.listing == null)
        throw new Error("أعضاء المراجعة أو إعلانها غير موجودين بعد.");
      const [r1, r2, r3] = reporters as [string, string, string];
      const insert = async (values: {
        reporter: string;
        type: string;
        target: string;
        targetUser: string;
        reason: string;
        details: string | null;
        label: string;
        hours: number;
        status?: string;
        assigned?: string | null;
      }): Promise<string> => {
        const result = await db.query<{ id: string }>(
          `insert into public.report
             (reporter_id, target_type, target_id, target_user_id, reason, details, target_label,
              status, assigned_to, created_at, updated_at)
           values ($1, $2::public.report_target_type, $3, $4, $5::public.report_reason, $6, $7,
                   $8::text::public.report_status, $9,
                   now() - make_interval(hours => $10::integer),
                   now() - make_interval(hours => $10::integer))
           returning id::text`,
          [
            values.reporter,
            values.type,
            values.target,
            values.targetUser,
            values.reason,
            values.details,
            values.label,
            values.status ?? "received",
            values.assigned ?? null,
            values.hours,
          ],
        );
        return result.rows[0]?.id ?? "";
      };
      // 1. A message case: the thread as the reporter saw it, the last message reported.
      const message = await insert({
        reporter: r1,
        type: "message",
        target: randomUUID(),
        targetUser: row.seller,
        reason: "harassment",
        details: "بعد أن اعتذرت عن الشراء صار يرسل رسائل مزعجة. (بلاغ مراجعة تجريبي)",
        label: REVIEW_SELLER_NAME,
        hours: 3,
      });
      const thread: [string, string, boolean][] = [
        [r1, "السلام عليكم، هل الإعلان ما زال متاحاً؟", false],
        [row.seller, "نعم متاح، السعر نهائي.", false],
        [r1, "شكراً، وجدت غيره أقرب لي. أعتذر.", false],
        [row.seller, "رسالة مزعجة تجريبية: لا ترسل لي ثم تختفي! (نص تجريبي للمراجعة)", true],
      ];
      for (const [index, [sender, body, reported]] of thread.entries()) {
        await db.query(
          `insert into public.report_evidence
             (report_id, position, captured_at, content, message_seq, is_reported)
           values ($1, $2::integer, now() - interval '3 hours',
                   jsonb_build_object('type', 'text', 'sender_id', $3::text, 'body', $4::text,
                     'created_at', now() - make_interval(hours => 4, mins => 50 - $2::integer * 10)),
                   $2::integer, $5)`,
          [message, index + 1, sender, body, reported],
        );
      }
      // 2. Two reports on one listing: one new, one in review with the owner.
      const label = row.title ?? "";
      const snapshot = JSON.stringify({
        title: row.title,
        description: row.description,
        price_minor: row.price,
        status: "active",
        seller_id: row.seller,
      });
      for (const [reporter, reason, hours, status, assigned] of [
        [r2, "misleading_price", 50, "received", null],
        [r3, "fraud", 26, "in_review", row.owner],
      ] as const) {
        const id = await insert({
          reporter,
          type: "listing",
          target: row.listing,
          targetUser: row.seller,
          reason,
          details: null,
          label,
          hours,
          status,
          assigned,
        });
        await db.query(
          `insert into public.report_evidence (report_id, position, captured_at, content)
           values ($1, 1, now() - make_interval(hours => $2::integer), $3::jsonb)`,
          [id, hours, snapshot],
        );
      }
      // 3. A member suspended until 20 days from now, reported again (DEC113: «إيقاف 7 أيام» does
      // not extend it, so it is disabled; «إيقاف 30 يوماً» does).
      await db.query(
        `update public.account_control set status = 'suspended',
                suspended_until = now() + interval '20 days' where user_id = $1`,
        [suspended],
      );
      const about = await insert({
        reporter: r2,
        type: "user",
        target: suspended,
        targetUser: suspended,
        reason: "spam",
        details: "يرسل الرابط نفسه لكل الأعضاء. (بلاغ مراجعة تجريبي)",
        label: REVIEW_SUSPENDED.name,
        hours: 8,
      });
      await db.query(
        `insert into public.report_evidence (report_id, position, captured_at, content)
         values ($1, 1, now() - interval '8 hours', $2::jsonb)`,
        [about, JSON.stringify({ display_name: REVIEW_SUSPENDED.name, user_id: suspended })],
      );
      // 4. A dismissed case, for the closed filter.
      const closed = await insert({
        reporter: r3,
        type: "user",
        target: row.seller,
        targetUser: row.seller,
        reason: "other",
        details: "لم يرد على رسالتي منذ يومين. (بلاغ مراجعة تجريبي)",
        label: REVIEW_SELLER_NAME,
        hours: 72,
      });
      await db.query(
        `update public.report set status = 'dismissed', closed_at = now() - interval '2 days',
                decision = 'dismiss', decision_reason = 'لا مخالفة: التأخر في الرد ليس مخالفة.',
                decided_by = $2, version = version + 1
          where id = $1`,
        [closed, row.owner],
      );
      await db.query("commit");
      return { message, suspended: about, count: 5 };
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  } finally {
    await db.end();
  }
}

/**
 * Task 7.4 (DEC114): the members of the admin panel's review: the suspended member of the cases
 * (20 more days, with the action behind it), a banned one, an active one with open cases and
 * seven actions, and a moderator with an open report on that member (DEC114 z). Every row is about
 * these accounts only and replaced at each run, an action the owner tried on them included. The
 * moderator role is given by grantReviewModerator() for the shots only.
 */
export const REVIEW_BANNED = {
  email: "review-banned@souqjamia1.test",
  name: "عضو محظور تجريبي",
} as const;
export const REVIEW_HISTORY = {
  email: "review-history@souqjamia1.test",
  name: "عضو له تاريخ تجريبي",
} as const;
export const REVIEW_MODERATOR = {
  email: "review-moderator@souqjamia1.test",
  name: "مشرف مراجعة تجريبي",
} as const;

export interface SeededAccounts {
  active: string;
  suspended: string;
  banned: string;
  history: string;
  moderator: string;
}

/** Run after seedReviewCases: it rebuilds the reporters' cases and the suspended member. */
export async function seedReviewAccounts(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<SeededAccounts> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    const make = (who: { email: string; name: string }) =>
      fakeMember(stack, db, who.email, who.name, deps);
    const suspended = await make(REVIEW_SUSPENDED);
    const banned = await make(REVIEW_BANNED);
    const history = await make(REVIEW_HISTORY);
    const moderator = await make(REVIEW_MODERATOR);
    const reporter = await make(REVIEW_CASE_REPORTERS[0]);
    const people = await db.query<{ owner: string | null; seller: string | null }>(
      `select (select id::text from auth.users where email = $1) as owner,
              (select id::text from auth.users where email = $2) as seller`,
      [REVIEW_BUYER_EMAIL, REVIEW_SELLER_EMAIL],
    );
    const owner = people.rows[0]?.owner ?? null;
    const seller = people.rows[0]?.seller ?? null;
    if (owner === null || seller === null) throw new Error("أعضاء المراجعة غير موجودين بعد.");
    await db.query("begin");
    try {
      const ours = [suspended, banned, history];
      await db.query(
        "update public.report set moderation_action_id = null where target_user_id = any($1::uuid[])",
        [ours],
      );
      await db.query("delete from public.moderation_log where target_user_id = any($1::uuid[])", [
        ours,
      ]);
      const old = "select id from public.report where target_user_id = $1";
      await db.query(`delete from public.report_evidence where report_id in (${old})`, [history]);
      await db.query("delete from public.report where target_user_id = $1", [history]);
      await db.query(
        `update public.account_control set status = 'suspended',
                suspended_until = now() + interval '20 days' where user_id = $1`,
        [suspended],
      );
      await db.query(
        "update public.account_control set status = 'banned', suspended_until = null where user_id = $1",
        [banned],
      );
      await db.query(
        "update public.account_control set status = 'active', suspended_until = null where user_id = $1",
        [history],
      );
      const log = (values: {
        target: string;
        action: string;
        reason: string;
        notice: string | null;
        daysAgo: number;
        days?: number;
        liftedDaysAgo?: number;
      }) =>
        db.query(
          `insert into public.moderation_log
             (actor_id, action, target_type, target_id, target_user_id, reason, notice_reason,
              suspend_days, ends_at, previous_status, reversed_at, created_at)
           values ($1, $2::text::public.moderation_action, 'user', $3, $3, $4,
                   $5::text::public.report_reason, $6::integer,
                   now() - make_interval(days => $7::integer) + make_interval(days => $6::integer),
                   case when $2::text in ('suspend', 'ban')
                        then 'active'::public.account_status end,
                   now() - make_interval(days => $8::integer),
                   now() - make_interval(days => $7::integer))`,
          [
            owner,
            values.action,
            values.target,
            values.reason,
            values.notice,
            values.days ?? null,
            values.daysAgo,
            values.liftedDaysAgo ?? null,
          ],
        );
      await log({
        target: suspended,
        action: "suspend",
        reason: "أرسل الرابط نفسه لأعضاء كثيرين بعد التحذير. (نص تجريبي)",
        notice: "spam",
        daysAgo: 10,
        days: 30,
      });
      await log({
        target: banned,
        action: "ban",
        reason: "طلب تحويلاً مسبقاً من أكثر من عضو ثم اختفى. (نص تجريبي)",
        notice: "fraud",
        daysAgo: 4,
      });
      const past: Parameters<typeof log>[0][] = [
        {
          target: history,
          action: "warning",
          reason: "أول مخالفة. (نص تجريبي)",
          notice: "spam",
          daysAgo: 60,
        },
        {
          target: history,
          action: "warning",
          reason: "كرر الإعلان نفسه. (نص تجريبي)",
          notice: "spam",
          daysAgo: 48,
        },
        {
          target: history,
          action: "suspend",
          reason: "لم يتوقف بعد تحذيرين. (نص تجريبي)",
          notice: "spam",
          daysAgo: 40,
          days: 7,
          liftedDaysAgo: 37,
        },
        {
          target: history,
          action: "unsuspend",
          reason: "اعتذر وحذف المكرر. (نص تجريبي)",
          notice: null,
          daysAgo: 37,
        },
        {
          target: history,
          action: "warning",
          reason: "أسلوب حاد مع مشترٍ. (نص تجريبي)",
          notice: "harassment",
          daysAgo: 21,
        },
        {
          target: history,
          action: "suspend",
          reason: "شتم مشترياً في محادثة. (نص تجريبي)",
          notice: "harassment",
          daysAgo: 15,
          days: 7,
        },
        {
          target: history,
          action: "warning",
          reason: "إلحاح بعد الرفض. (نص تجريبي)",
          notice: "harassment",
          daysAgo: 3,
        },
      ];
      for (const item of past) await log(item);
      for (const [by, reason, hours] of [
        [reporter, "harassment", 30],
        [moderator, "spam", 6],
      ] as const) {
        const report = await db.query<{ id: string }>(
          `insert into public.report
             (reporter_id, target_type, target_id, target_user_id, reason, details, target_label,
              created_at, updated_at)
           values ($1, 'user', $2, $2, $3::text::public.report_reason,
                   'بلاغ مراجعة تجريبي', $4, now() - make_interval(hours => $5::integer),
                   now() - make_interval(hours => $5::integer))
           returning id::text`,
          [by, history, reason, REVIEW_HISTORY.name, hours],
        );
        await db.query(
          `insert into public.report_evidence (report_id, position, captured_at, content)
           values ($1, 1, now() - make_interval(hours => $2::integer), $3::jsonb)`,
          [
            report.rows[0]?.id,
            hours,
            JSON.stringify({ display_name: REVIEW_HISTORY.name, user_id: history }),
          ],
        );
      }
      await db.query("commit");
      return { active: seller, suspended, banned, history, moderator };
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  } finally {
    await db.end();
  }
}

/** DEC114 z: the review moderator's role, for the shots only; `present: false` takes it back. */
export async function grantReviewModerator(
  stack: ReviewStack,
  present: boolean,
  deps: ReviewDeps = realDeps,
): Promise<void> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  try {
    await db.query("begin");
    await db.query("select set_config('app.role_maintenance', 'on', true)");
    const who = "(select id from auth.users where email = $1)";
    await db.query(`delete from app.admin_session where user_id = ${who}`, [
      REVIEW_MODERATOR.email,
    ]);
    await db.query(`delete from public.role_grant where user_id = ${who}`, [
      REVIEW_MODERATOR.email,
    ]);
    if (present) {
      await db.query(
        `insert into public.role_grant (user_id, role, granted_by, reason)
         select m.id, 'moderator', o.id, 'يساعد في مراجعة البلاغات'
           from auth.users m, auth.users o where m.email = $1 and o.email = $2`,
        [REVIEW_MODERATOR.email, REVIEW_BUYER_EMAIL],
      );
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }
}

/** Task 7.5 (DEC115): the member whose content the review owner moderated. */
export const REVIEW_CONTENT_MEMBER = {
  email: "review-content@souqjamia1.test",
  name: "صاحب محتوى تجريبي",
} as const;
export const REVIEW_CONTENT_BUYER = {
  email: "review-content-buyer@souqjamia1.test",
  name: "مشتري محتوى تجريبي",
} as const;

export interface SeededContent {
  member: string;
  /** A visible listing with a pending deal (DEC115 r). */
  pending: string;
  hiddenListing: string;
  reported: string;
  hiddenWanted: string;
  hiddenReview: string;
  /** The completed deal of the hidden review. */
  deal: string;
}

/**
 * Task 7.5: hidden content and what its owner sees. Hidden through app.hide_content with the review
 * owner as the actor, so the log and the notices are the real ones. The member's content is made
 * once (found again by its titles); a pending deal lives 7 days (DEC106), then pnpm db:reset brings it back.
 */
export async function seedReviewContent(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<SeededContent> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  const one = async (text: string, params: unknown[]): Promise<string> => {
    const id = (await db.query<{ id: string }>(text, params)).rows[0]?.id;
    if (id === undefined) throw new Error("بيانات المحتوى التجريبية ناقصة.");
    return id;
  };
  try {
    const who = REVIEW_CONTENT_MEMBER;
    const member = await fakeMember(stack, db, who.email, who.name, deps);
    const buyer = await fakeMember(
      stack,
      db,
      REVIEW_CONTENT_BUYER.email,
      REVIEW_CONTENT_BUYER.name,
      deps,
    );
    const reporter = await fakeMember(
      stack,
      db,
      REVIEW_CASE_REPORTERS[0].email,
      REVIEW_CASE_REPORTERS[0].name,
      deps,
    );
    const moderator = await fakeMember(
      stack,
      db,
      REVIEW_MODERATOR.email,
      REVIEW_MODERATOR.name,
      deps,
    );
    const owner = await one("select id::text as id from auth.users where email = $1", [
      REVIEW_BUYER_EMAIL,
    ]);
    const titles = {
      pending: "سماعة تجريبية عليها صفقة معلّقة",
      hidden: "شاحن تجريبي مخفي",
      reported: "حقيبة تجريبية عليها بلاغ",
      sold: "مصباح مكتب تجريبي مباع",
      wanted: "أبحث عن طابعة تجريبية",
    };
    const present = await db.query("select 1 from public.listing where seller_id = $1 limit 1", [
      member,
    ]);
    if (present.rowCount === 0) {
      const tools = await loadTools(stack);
      const category = await one(
        "select id::text as id from public.category where key = 'electronics'",
        [],
      );
      const ids: Record<string, string> = {};
      for (const [index, key] of (["pending", "hidden", "reported", "sold"] as const).entries()) {
        ids[key] = await insertReviewListing(db, tools, {
          sellerId: member,
          categoryId: category,
          item: {
            title: titles[key],
            detail: "نص تجريبي لصفحة المحتوى في الإدارة.",
            category: "electronics",
            condition: "good",
            priceMinor: 12_000,
            negotiable: true,
          },
          svg: picture("electronics", index),
          width: 800,
          height: 600,
          hoursAgo: 30 + index,
        });
      }
      await db.query("begin");
      try {
        const wanted = await one(
          `insert into public.wanted_request (requester_id, category_id, title, description,
                                              budget_minor, urgent, expires_at)
           values ($1, $2, $3, 'نص تجريبي لطلب شراء مخفي.', 20000, true, now() + interval '30 days')
           returning id::text as id`,
          [member, category, titles.wanted],
        );
        const deal = async (listing: string | undefined, title: string) => {
          const conversation = await one(
            `insert into public.conversation (listing_id, buyer_id, seller_id, context_snapshot,
                                              last_seq, last_activity_at)
             values ($1, $2, $3, jsonb_build_object('title', $4::text, 'price_minor', 12000,
                     'is_negotiable', true, 'thumbnail_media_id', null), 1, now())
             returning id::text as id`,
            [listing, buyer, member, title],
          );
          await db.query(
            "insert into public.conversation_member (conversation_id, user_id) values ($1, $2), ($1, $3)",
            [conversation, buyer, member],
          );
          const message = await one(
            `insert into public.message (conversation_id, message_seq, sender_id, type,
                                         client_message_id)
             values ($1, 1, $2, 'deal', gen_random_uuid()) returning id::text as id`,
            [conversation, member],
          );
          return one(
            `insert into public.deal (conversation_id, message_id, listing_id, seller_id, buyer_id,
                                      seller_confirmed_at, expires_at)
             values ($1, $2, $3, $4, $5, now(), now() + interval '7 days') returning id::text as id`,
            [conversation, message, listing, member, buyer],
          );
        };
        await deal(ids.pending, titles.pending);
        const done = await deal(ids.sold, titles.sold);
        await db.query(
          `update public.deal set status = 'completed', buyer_confirmed_at = now(),
                  completed_at = now(), version = version + 1 where id = $1`,
          [done],
        );
        await db.query(
          `update public.listing set status = 'sold', sold_at = now(), version = version + 1,
                  updated_at = now() where id = $1`,
          [ids.sold],
        );
        await insertReview(db, done, member, buyer, "buyer", 1, "تعليق غير لائق. (نص تجريبي)");
        await insertReview(db, done, buyer, member, "seller", 4, "تعامل جيد. (تقييم تجريبي)");
        const review = await one(
          "select id::text as id from public.review where deal_id = $1 and author_id = $2",
          [done, member],
        );
        for (const [type, id, reason, notice] of [
          ["listing", ids.hidden, "الصورة لا تخص الغرض. (نص تجريبي)", "fraud"],
          ["wanted", wanted, "كرر الطلب نفسه. (نص تجريبي)", "spam"],
          ["review", review, "شتيمة في التعليق. (نص تجريبي)", "harassment"],
        ] as const) {
          await db.query(
            "select app.hide_content($1, $2, $3, $4, $5::text::public.report_reason, null)",
            [owner, type, id, reason, notice],
          );
        }
        await db.query(
          `select app.reset_display_name($1, $2, 'اسم غير لائق. (نص تجريبي)',
                                         'inappropriate_content', null)`,
          [owner, member],
        );
        for (const [by, type, target, reason, label] of [
          [reporter, "listing", ids.reported, "fraud", titles.reported],
          [moderator, "user", member, "harassment", who.name],
        ] as const) {
          await db.query(
            `insert into public.report (reporter_id, target_type, target_id, target_user_id, reason,
                                        details, target_label)
             values ($1, $2::text::public.report_target_type, $3, $4,
                     $5::text::public.report_reason, 'بلاغ مراجعة تجريبي', $6)`,
            [by, type, target, member, reason, label],
          );
        }
        await db.query("commit");
      } catch (error) {
        await db.query("rollback");
        throw error;
      }
    }
    // The latest hidden first in the list, above what the tests left in the local database.
    for (const [table, column] of [
      ["listing", "seller_id"],
      ["wanted_request", "requester_id"],
      ["review", "author_id"],
    ] as const) {
      await db.query(
        `update public.${table} set moderation_hidden_at = now(), version = version + 1
          where ${column} = $1 and moderation_hidden_at is not null`,
        [member],
      );
    }
    const listing = (title: string) =>
      one("select id::text as id from public.listing where seller_id = $1 and title = $2", [
        member,
        title,
      ]);
    const review = await db.query<{ id: string; deal: string }>(
      "select id::text as id, deal_id::text as deal from public.review where author_id = $1",
      [member],
    );
    return {
      member,
      pending: await listing(titles.pending),
      hiddenListing: await listing(titles.hidden),
      reported: await listing(titles.reported),
      hiddenWanted: await one(
        "select id::text as id from public.wanted_request where requester_id = $1",
        [member],
      ),
      hiddenReview: review.rows[0]?.id ?? "",
      deal: review.rows[0]?.deal ?? "",
    };
  } finally {
    await db.end();
  }
}

/** Task 8.1 (DEC119): the member who leaves, made again and deleted for good on each run. */
export const REVIEW_LEAVING = {
  email: "review-leaving@souqjamia1.test",
  name: "عضو مغادر تجريبي",
} as const;

export interface SeededDeletion {
  /** A conversation and a completed deal with a member deleted for good. */
  conversation: string;
  deal: string;
  /** A completed deal whose conversation has passed its 365 days. */
  dealAlone: string;
}

/**
 * Task 8.1: what the other party (REVIEW_CONTENT_BUYER) sees after a final deletion, and a deal
 * without its conversation. The deletion is the real one (app.purge_account, app.purge_conversation)
 * on the rows this run adds only. The last run's result is found again, so nothing is added twice.
 */
export async function seedReviewDeletion(
  stack: ReviewStack,
  deps: ReviewDeps = realDeps,
): Promise<SeededDeletion> {
  assertReviewTarget(stack.apiUrl, "عنوان Supabase");
  assertReviewTarget(stack.dbUrl, "عنوان القاعدة");
  const db = await deps.connect(stack.dbUrl);
  const one = async (text: string, params: unknown[]): Promise<string> => {
    const id = (await db.query<{ id: string }>(text, params)).rows[0]?.id;
    if (id === undefined) throw new Error("بيانات الحذف التجريبية ناقصة.");
    return id;
  };
  try {
    const buyer = await fakeMember(
      stack,
      db,
      REVIEW_CONTENT_BUYER.email,
      REVIEW_CONTENT_BUYER.name,
      deps,
    );
    const titles = { kept: "طاولة تجريبية لعضو حُذف", alone: "رف تجريبي بلا محادثة" };
    const find = async () => {
      const { rows } = await db.query<{ deal: string; conversation: string; title: string }>(
        `select d.id::text as deal, c.id::text as conversation, c.context_snapshot ->> 'title' as title
           from public.deal d join public.conversation c on c.id = d.conversation_id
          where d.buyer_id = $1 and c.context_snapshot ->> 'title' = any($2::text[])`,
        [buyer, [titles.kept, titles.alone]],
      );
      const kept = rows.find((row) => row.title === titles.kept);
      const alone = rows.find((row) => row.title === titles.alone);
      return kept === undefined || alone === undefined
        ? null
        : { conversation: kept.conversation, deal: kept.deal, dealAlone: alone.deal };
    };
    const before = await find();
    if (before !== null) return before;

    const leaving = await fakeMember(stack, db, REVIEW_LEAVING.email, REVIEW_LEAVING.name, deps);
    const other = await fakeMember(
      stack,
      db,
      REVIEW_CONTENT_MEMBER.email,
      REVIEW_CONTENT_MEMBER.name,
      deps,
    );
    const category = await one(
      "select id::text as id from public.category where key = 'room_furniture'",
      [],
    );
    // The completed deal of a sold listing `days` ago, with a few messages, as the app leaves them.
    const record = async (seller: string, title: string, days: number): Promise<string> => {
      const at = new Date(Date.now() - days * 86_400_000).toISOString();
      const listing = await one(
        `insert into public.listing (seller_id, category_id, title, description, condition,
                                     price_minor, is_negotiable, status, sold_at, created_at)
         values ($1, $2, $3, 'نص تجريبي لإعلان مباع.', 'good', 15000, true, 'sold', $4, $4)
         returning id::text as id`,
        [seller, category, title, at],
      );
      const conversation = await one(
        `insert into public.conversation (listing_id, buyer_id, seller_id, context_snapshot,
                                          last_seq, last_activity_at, created_at)
         values ($1, $2, $3, jsonb_build_object('title', $4::text, 'price_minor', 15000,
                 'is_negotiable', true, 'thumbnail_media_id', null), 4, $5, $5)
         returning id::text as id`,
        [listing, buyer, seller, title, at],
      );
      await db.query(
        "insert into public.conversation_member (conversation_id, user_id) values ($1, $2), ($1, $3)",
        [conversation, buyer, seller],
      );
      for (const [index, body] of [
        "السلام عليكم، هل ما زال متاحاً؟",
        "وعليكم السلام، نعم متاح",
        "ممتاز، نلتقي اليوم",
      ].entries()) {
        await db.query(
          `insert into public.message (conversation_id, message_seq, sender_id, type, body,
                                       client_message_id, created_at)
           values ($1, $2, $3, 'text', $4, gen_random_uuid(), $5)`,
          [conversation, index + 1, index === 1 ? seller : buyer, body, at],
        );
      }
      const message = await one(
        `insert into public.message (conversation_id, message_seq, sender_id, type,
                                     client_message_id, created_at)
         values ($1, 4, $2, 'deal', gen_random_uuid(), $3) returning id::text as id`,
        [conversation, seller, at],
      );
      const deal = await one(
        `insert into public.deal (conversation_id, message_id, listing_id, seller_id, buyer_id,
                                  status, seller_confirmed_at, buyer_confirmed_at, completed_at,
                                  expires_at, created_at)
         values ($1, $2, $3, $4, $5, 'completed', $6, $6, $6,
                 $6::timestamptz + interval '7 days', $6)
         returning id::text as id`,
        [conversation, message, listing, seller, buyer, at],
      );
      await db.query(
        `insert into public.review (deal_id, author_id, subject_id, subject_role, rating, comment,
                                    created_at)
         values ($1, $2, $3, 'buyer', 5, 'تعامل ممتاز', $4)`,
        [deal, seller, buyer, at],
      );
      return conversation;
    };
    await db.query("begin");
    try {
      await record(leaving, titles.kept, 40);
      await db.query(
        `update public.account_control
            set deletion_requested_at = now() - interval '31 days', version = version + 1
          where user_id = $1`,
        [leaving],
      );
      await db.query("select app.purge_account($1)", [leaving]);
      const alone = await record(other, titles.alone, 400);
      await db.query("select app.purge_conversation($1, app.app_now())", [alone]);
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
    const after = await find();
    if (after === null) throw new Error("بيانات الحذف التجريبية ناقصة.");
    return after;
  } finally {
    await db.end();
  }
}
