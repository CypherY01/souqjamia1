// Task 4.7: the public profile reads. API017 (FR14, UC04, TC05), API018 (FR14, NFR14, TC80),
// API019 (task 6.2: the public reviews, DEC108) and the active wanted requests of the
// profile page (DEC88 item a). Read through app.public_profile(), app.profile_listings() and
// app.profile_wanted() (DEC77: named columns). Framework-free, so integration tests run it as is.
//  - DEC88 item c: a hidden or deleted profile (suspended, banned, awaiting deletion) is the
//    generic 404, with no reason; its listings and reviews too.
//  - The avatar's URLs only when its public copies exist (avatar.publish has run), else null:
//    the page shows the initial.
//  - API018's cursor is signed and bound to the profile and the status: its keys are the last
//    card's sort value (created_at or sold_at, as text to the microsecond) and its id (owner
//    item f). is_favorite for a member only, in the same transaction (task 4.5, owner item d).
//  - Not counted in RL04: reading a profile is not a search (owner item g).
import type { enums } from "@souq/domain";
import type { CatalogRef } from "../catalog.ts";
import type { Tx } from "../db/app-client.ts";
import { favoriteFieldOf, favoriteFlags } from "../favorites/flags.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import {
  cardOf,
  REF_COLUMNS,
  type CardColumns,
  type ListingCard,
  type PublicProfile,
  type PublicReadContext,
} from "../listings/public.ts";
import { publicImageSet, type ImageSet } from "../media/public.ts";
import { readRating, type Rating } from "../reviews/ratings.ts";
import { profileReviewPage, type ProfileReviewPage } from "../reviews/reviews.ts";
import {
  WANTED_CARD_COLUMNS,
  wantedCardOf,
  type WantedCard,
  type WantedCardColumns,
} from "../wanted/public.ts";

export type ProfileListingStatus = Extract<enums.ListingStatus, "active" | "sold">;

/** The tab counts of the profile page (owner item e). */
export interface ProfileCounts {
  active: number;
  sold: number;
  wanted: number;
}

export interface ProfileListingPage {
  cards: ListingCard[];
  nextCursor: string | null;
}

interface ProfileRow {
  profile_id: string;
  display_name: string;
  college_id: string | null;
  college_key: string | null;
  college_label_ar: string | null;
  college_label_en: string | null;
  joined_month: string;
  avatar_media_id: string | null;
  student_badge: boolean;
  rating_count: number;
  /** Task 6.2: from app.member_ratings() in the same transaction (TC80), not from SQL. */
  rating: Rating;
  active_count: number;
  sold_count: number;
  wanted_count: number;
}

interface ListingRow extends CardColumns {
  sort_key: string;
}

// joined_month in Riyadh time, as the listing page shows it (BR14).
const PROFILE_COLUMNS = `profile_id, display_name, college_id, college_key, college_label_ar,
  college_label_en,
  pg_catalog.to_char(joined_at at time zone 'Asia/Riyadh', 'YYYY-MM') as joined_month,
  avatar_media_id, student_badge, rating_count, active_count, sold_count, wanted_count`;

const LISTING_COLUMNS = `listing_id, title, price_minor, is_negotiable, condition::text as condition,
  ${REF_COLUMNS}, status::text as status, seller_student_badge, created_at, sort_key,
  primary_media_id, primary_public_ready`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function profileOf(row: ProfileRow, supabaseUrl: string): PublicProfile {
  const college: CatalogRef | null =
    row.college_id === null || row.college_key === null
      ? null
      : {
          id: row.college_id,
          key: row.college_key,
          label_ar: row.college_label_ar ?? "",
          label_en: row.college_label_en,
        };
  return {
    id: row.profile_id,
    display_name: row.display_name,
    avatar: row.avatar_media_id === null ? null : publicImageSet(supabaseUrl, row.avatar_media_id),
    college,
    joined_month: row.joined_month,
    student_badge: row.student_badge,
    // Task 6.2 (TC80, DEC108): from the public reviews; «بائع جديد» while there is none (TC05).
    rating: row.rating,
  };
}

async function profileRow(tx: Tx, id: string): Promise<ProfileRow | null> {
  const result = await tx.query<Omit<ProfileRow, "rating">>(
    `select ${PROFILE_COLUMNS} from app.public_profile($1)`,
    [id],
  );
  const row = result.rows[0];
  return row === undefined ? null : { ...row, rating: await readRating(tx, id) };
}

/** What API018's cursor is bound to: the profile and the status. */
function cursorFilters(profileId: string, status: ProfileListingStatus): Record<string, unknown> {
  return { list: "profile_listings", profile: profileId.toLowerCase(), status };
}

function afterOf(
  appSecret: string,
  cursor: string | null,
  profileId: string,
  status: ProfileListingStatus,
): [string, string] | [null, null] {
  if (cursor === null) return [null, null];
  const keys = decodeCursor(appSecret, cursor, cursorFilters(profileId, status));
  const [value, id] = keys;
  if (keys.length !== 2 || typeof value !== "string" || typeof id !== "string" || !UUID.test(id)) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [value, id];
}

async function listingPage(
  tx: Tx,
  ctx: PublicReadContext,
  profileId: string,
  status: ProfileListingStatus,
  cursor: string | null,
  limit: number,
): Promise<ProfileListingPage> {
  const after = afterOf(ctx.appSecret, cursor, profileId, status);
  const result = await tx.query<ListingRow>(
    `select ${LISTING_COLUMNS}
       from app.profile_listings($1, $2::public.listing_status, $3, $4::uuid, $5)`,
    [profileId, status, after[0], after[1], limit + 1],
  );
  const page = result.rows.slice(0, limit);
  const saved =
    ctx.claims === null
      ? null
      : await favoriteFlags(
          tx,
          page.map((row) => row.listing_id),
        );
  const cards = page.map((row) => ({
    ...cardOf(row, ctx.supabaseUrl),
    ...favoriteFieldOf(saved, row.listing_id),
  }));
  const last = page.at(-1);
  return {
    cards,
    nextCursor:
      result.rows.length > limit && last !== undefined
        ? encodeCursor(
            ctx.appSecret,
            [last.sort_key, last.listing_id],
            cursorFilters(profileId, status),
          )
        : null,
  };
}

/** API017 (FR14): the public profile, or null for the generic 404 (DEC88 item c). */
export async function readPublicProfile(
  ctx: PublicReadContext,
  id: string,
): Promise<PublicProfile | null> {
  if (!UUID.test(id)) return null;
  const row = await ctx.db.withActor(ctx.claims, ctx.traceId, (tx) => profileRow(tx, id));
  return row === null ? null : profileOf(row, ctx.supabaseUrl);
}

/** The status, cursor and limit of an API018 request; BAD_REQUEST with the field code. */
export function profileListingsRequest(params: URLSearchParams): {
  status: ProfileListingStatus;
  cursor: string | null;
  limit: number;
} {
  const status = params.get("status") ?? "active";
  if (status !== "active" && status !== "sold") {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "status", code: "invalid_value" }],
    });
  }
  const cursor = params.get("cursor");
  return {
    status,
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

/** API018 (FR14, TC80): one page of the profile's listings, or null for the generic 404. */
export async function readProfileListings(
  ctx: PublicReadContext,
  id: string,
  request: { status: ProfileListingStatus; cursor: string | null; limit: number },
): Promise<ProfileListingPage | null> {
  if (!UUID.test(id)) return null;
  return ctx.db.withActor(ctx.claims, ctx.traceId, async (tx) => {
    if ((await profileRow(tx, id)) === null) return null;
    return listingPage(tx, ctx, id, request.status, request.cursor, request.limit);
  });
}

/** The cursor and limit of an API019 request (the limit is checked, BAD_REQUEST). */
export function profileReviewsRequest(params: URLSearchParams): {
  cursor: string | null;
  limit: number;
} {
  const cursor = params.get("cursor");
  return {
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

/** API019 (FR14, TC80, DEC108): one page of the public reviews, or null for the generic 404. */
export async function readProfileReviews(
  ctx: PublicReadContext,
  id: string,
  request: { cursor: string | null; limit: number },
): Promise<ProfileReviewPage | null> {
  if (!UUID.test(id)) return null;
  return ctx.db.withActor(ctx.claims, ctx.traceId, async (tx) => {
    const row = await profileRow(tx, id);
    if (row === null) return null;
    return profileReviewPage(tx, ctx, id, request.cursor, request.limit, row.rating);
  });
}

export type ProfileTab = "listings" | "sold" | "wanted" | "reviews";

export interface ProfilePageData {
  profile: PublicProfile;
  counts: ProfileCounts;
  /** The listings or sold tab. */
  listings: ProfileListingPage | null;
  /** The wanted tab (at most 20, no cursor). */
  wanted: WantedCard[] | null;
  /** Task 6.2: the reviews tab. */
  reviews: ProfileReviewPage | null;
}

/** /profile/{id}: the profile, its counts and the tab's content in one transaction, or null. */
export async function readProfilePage(
  ctx: PublicReadContext,
  id: string,
  tab: ProfileTab,
  cursor: string | null,
  limit: number,
): Promise<ProfilePageData | null> {
  if (!UUID.test(id)) return null;
  return ctx.db.withActor(ctx.claims, ctx.traceId, async (tx) => {
    const row = await profileRow(tx, id);
    if (row === null) return null;
    let listings: ProfileListingPage | null = null;
    let wanted: WantedCard[] | null = null;
    let reviews: ProfileReviewPage | null = null;
    if (tab === "listings" || tab === "sold") {
      listings = await listingPage(
        tx,
        ctx,
        id,
        tab === "listings" ? "active" : "sold",
        cursor,
        limit,
      );
    } else if (tab === "wanted") {
      const result = await tx.query<WantedCardColumns>(
        `select ${WANTED_CARD_COLUMNS} from app.profile_wanted($1)`,
        [id],
      );
      wanted = result.rows.map(wantedCardOf);
    } else {
      reviews = await profileReviewPage(tx, ctx, id, cursor, limit, row.rating);
    }
    return {
      profile: profileOf(row, ctx.supabaseUrl),
      counts: { active: row.active_count, sold: row.sold_count, wanted: row.wanted_count },
      listings,
      wanted,
      reviews,
    };
  });
}

/** DEC104 (task m2): one open item of a profile that «راسل البائع» can start a conversation on. */
export interface ContactItem {
  type: "listing" | "wanted";
  id: string;
  title: string;
  /** A listing's price, a request's budget (null: no budget). */
  amountMinor: number | null;
  image: ImageSet | null;
}

/** At most this many of each kind in the «عن أي إعلان أو طلب؟» list. */
export const CONTACT_ITEMS_MAX = 20;

/**
 * DEC104: the profile's open items (active listings, newest first, then active wanted requests)
 * the reader can start a conversation on: for a member, those a block stops (DEC95 c, the same
 * app.contact_blocked as the listing and wanted pages) are left out. Null for the generic 404.
 */
export async function readProfileContactItems(
  ctx: PublicReadContext,
  id: string,
): Promise<ContactItem[] | null> {
  if (!UUID.test(id)) return null;
  return ctx.db.withActor(ctx.claims, ctx.traceId, async (tx) => {
    if ((await profileRow(tx, id)) === null) return null;
    const listings = await tx.query<ListingRow>(
      `select ${LISTING_COLUMNS}
         from app.profile_listings($1, 'active'::public.listing_status, null, null, $2)`,
      [id, CONTACT_ITEMS_MAX],
    );
    const wanted = await tx.query<WantedCardColumns>(
      `select ${WANTED_CARD_COLUMNS} from app.profile_wanted($1)`,
      [id],
    );
    const items: ContactItem[] = [
      ...listings.rows.map((row): ContactItem => {
        const card = cardOf(row, ctx.supabaseUrl);
        return {
          type: "listing",
          id: card.id,
          title: card.title,
          amountMinor: card.price_minor,
          image: card.primary_image,
        };
      }),
      ...wanted.rows.slice(0, CONTACT_ITEMS_MAX).map((row): ContactItem => ({
        type: "wanted",
        id: row.wanted_id,
        title: row.title,
        amountMinor: row.budget_minor,
        image: null,
      })),
    ];
    if (ctx.claims === null || items.length === 0) return items;
    const blocked = await tx.query<{ id: string }>(
      `select x.id::text as id
         from unnest($1::uuid[], $2::text[]) as x(id, kind)
        where app.contact_blocked(
                case when x.kind = 'listing' then x.id end,
                case when x.kind = 'wanted' then x.id end)`,
      [items.map((item) => item.id), items.map((item) => item.type)],
    );
    const stopped = new Set(blocked.rows.map((row) => row.id));
    return items.filter((item) => !stopped.has(item.id));
  });
}
