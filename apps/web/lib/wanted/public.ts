// Task 4.6: the public wanted reads. API042 (FR25, DEC84, DEC87) for the API, /wanted and the home
// page, and API043 (FR25, owner item 1) for the API and /wanted/{id}. Read through
// app.wanted_list() and app.public_wanted() (DEC77: named columns). Framework-free, so
// integration tests run it as is.
//  - The cursor is signed and bound to the filters: its keys are the last card's match tier, its
//    created_at as text (to the microsecond) and its id.
//  - The requester's avatar (task 4.7, DEC88): its public URLs when its copies exist, else null
//    (the initial fallback). Student badge false (7.6), rating count 0 (6.2).
import {
  matchKindOf,
  parseWantedParams,
  type enums,
  type MatchKind,
  type WantedFilters,
} from "@souq/domain";
import type { CatalogRef, MeetingPointRef } from "../catalog.ts";
import { decodeCursor, encodeCursor, parseLimit } from "../http/cursor.ts";
import { ApiError } from "../http/errors.ts";
import { REF_COLUMNS, type PublicProfile, type PublicReadContext } from "../listings/public.ts";
import { publicImageSet } from "../media/public.ts";
import { contactBlocked } from "../blocks/blocks.ts";

/** The contract's WantedCard. */
export interface WantedCard {
  id: string;
  title: string;
  description: string;
  category: CatalogRef;
  location: MeetingPointRef | null;
  budget_minor: number | null;
  urgent: boolean;
  status: enums.WantedStatus;
  requester_student_badge: boolean;
  created_at: string;
  /** DEC87: with a query only. */
  match?: MatchKind;
}

export type WantedDisabledReason =
  | "sign_in_required"
  | "own_content"
  | "account_restricted"
  | "context_closed"
  | "no_budget"
  | "free_item"
  | "blocked";

/** The contract's WantedDetail. */
export interface WantedDetail extends WantedCard {
  requester: PublicProfile;
  capabilities: {
    can_contact: boolean;
    can_offer: boolean;
    disabled_reason: WantedDisabledReason | null;
  };
}

export interface WantedPage {
  cards: WantedCard[];
  nextCursor: string | null;
}

export interface WantedRefColumns {
  category_id: string;
  category_key: string;
  category_label_ar: string;
  category_label_en: string | null;
  location_id: string | null;
  location_key: string | null;
  location_kind: enums.MeetingPointKind | null;
  location_label_ar: string | null;
  location_label_en: string | null;
}

/** The card columns that app.wanted_list() and app.profile_wanted() both return. */
export interface WantedCardColumns extends WantedRefColumns {
  wanted_id: string;
  title: string;
  description: string;
  budget_minor: number | null;
  urgent: boolean;
  status: enums.WantedStatus;
  requester_student_badge: boolean;
  created_at: Date;
}

interface CardRow extends WantedCardColumns {
  created_key: string;
  match_tier: number;
}

interface DetailRow extends WantedRefColumns {
  wanted_id: string;
  title: string;
  description: string;
  budget_minor: number | null;
  urgent: boolean;
  status: enums.WantedStatus;
  created_at: Date;
  requester_id: string;
  requester_display_name: string;
  requester_college_id: string | null;
  requester_college_key: string | null;
  requester_college_label_ar: string | null;
  requester_college_label_en: string | null;
  requester_joined_month: string;
  requester_avatar_media_id: string | null;
  requester_student_badge: boolean;
  requester_rating_count: number;
  can_contact: boolean;
  can_offer: boolean;
  disabled_reason: WantedDisabledReason | null;
}

export const WANTED_CARD_COLUMNS = `wanted_id, title, description, ${REF_COLUMNS}, budget_minor,
  urgent, status::text as status, requester_student_badge, created_at`;

const CARD_COLUMNS = `${WANTED_CARD_COLUMNS}, created_key, match_tier`;

// joined_month in Riyadh time, as the listing page shows it (BR14).
const DETAIL_COLUMNS = `wanted_id, title, description, ${REF_COLUMNS}, budget_minor, urgent,
  status::text as status, created_at, requester_id, requester_display_name, requester_college_id,
  requester_college_key, requester_college_label_ar, requester_college_label_en,
  pg_catalog.to_char(requester_joined_at at time zone 'Asia/Riyadh', 'YYYY-MM') as requester_joined_month,
  requester_avatar_media_id, requester_student_badge, requester_rating_count, can_contact, can_offer, disabled_reason`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function wantedRefsOf(row: WantedRefColumns): Pick<WantedCard, "category" | "location"> {
  return {
    category: {
      id: row.category_id,
      key: row.category_key,
      label_ar: row.category_label_ar,
      label_en: row.category_label_en,
    },
    location:
      row.location_id === null || row.location_key === null || row.location_kind === null
        ? null
        : {
            id: row.location_id,
            key: row.location_key,
            kind: row.location_kind,
            label_ar: row.location_label_ar ?? "",
            label_en: row.location_label_en,
          },
  };
}

/** One wanted card from its columns. */
export function wantedCardOf(row: WantedCardColumns): WantedCard {
  return {
    id: row.wanted_id,
    title: row.title,
    description: row.description,
    ...wantedRefsOf(row),
    budget_minor: row.budget_minor,
    urgent: row.urgent,
    status: row.status,
    requester_student_badge: row.requester_student_badge,
    created_at: row.created_at.toISOString(),
  };
}

/** What the cursor is bound to: the list, the query as typed and the filters. */
function cursorFilters(filters: WantedFilters): Record<string, unknown> {
  return {
    list: "wanted",
    q: filters.q,
    category: filters.category,
    location: filters.location,
    urgent: filters.urgent,
  };
}

type After = [number, string, string] | [null, null, null];

function afterOf(appSecret: string, cursor: string | null, filters: WantedFilters): After {
  if (cursor === null) return [null, null, null];
  const keys = decodeCursor(appSecret, cursor, cursorFilters(filters));
  const [tier, value, id] = keys;
  if (
    keys.length !== 3 ||
    (tier !== 1 && tier !== 2) ||
    typeof value !== "string" ||
    typeof id !== "string" ||
    !UUID.test(id)
  ) {
    throw new ApiError("INVALID_CURSOR");
  }
  return [tier, value, id];
}

/**
 * One page of public wanted cards (API042, FR25): `limit` cards and the cursor of the next page,
 * or null on the last one. INVALID_CURSOR for a forged cursor or one made with other filters.
 */
export async function searchWanted(
  ctx: PublicReadContext,
  filters: WantedFilters,
  cursor: string | null,
  limit: number,
): Promise<WantedPage> {
  const after = afterOf(ctx.appSecret, cursor, filters);
  const rows = await ctx.db.withActor(ctx.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<CardRow>(
      `select ${CARD_COLUMNS}
         from app.wanted_list($1, $2::public.category_key, $3::uuid, $4, $5::smallint, $6,
                              $7::uuid, $8)`,
      [
        filters.q,
        filters.category,
        filters.location,
        filters.urgent,
        after[0],
        after[1],
        after[2],
        limit + 1,
      ],
    );
    return result.rows;
  });
  const page = rows.slice(0, limit);
  const cards = page.map((row) => {
    const card = wantedCardOf(row);
    if (filters.q !== null) card.match = matchKindOf(row.match_tier);
    return card;
  });
  const last = page.at(-1);
  return {
    cards,
    nextCursor:
      rows.length > limit && last !== undefined
        ? encodeCursor(
            ctx.appSecret,
            [last.match_tier, last.created_key, last.wanted_id],
            cursorFilters(filters),
          )
        : null,
  };
}

/** The filters, cursor and limit of an API042 request; BAD_REQUEST with every field code. */
export function wantedRequest(params: URLSearchParams): {
  filters: WantedFilters;
  cursor: string | null;
  limit: number;
} {
  const parsed = parseWantedParams(params);
  if (!parsed.ok) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: parsed.errors.map(({ field, code }) => ({ field, code })),
    });
  }
  const cursor = params.get("cursor");
  return {
    filters: parsed.filters,
    cursor: cursor === null || cursor === "" ? null : cursor,
    limit: parseLimit(params.get("limit")),
  };
}

/** API043 (FR25): the public request, or null for the generic 404. */
export async function readPublicWanted(
  ctx: PublicReadContext,
  id: string,
): Promise<WantedDetail | null> {
  if (!UUID.test(id)) return null;
  const row = await ctx.db.withActor(ctx.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<DetailRow>(
      `select ${DETAIL_COLUMNS} from app.public_wanted($1)`,
      [id],
    );
    const found = result.rows[0];
    if (found === undefined) return null;
    // DEC95 c (task 5.7): a block with the requester and no conversation of the reader's here.
    const blocked = ctx.claims === null ? false : await contactBlocked(tx, { wantedId: id });
    return { ...found, blocked };
  });
  if (row === null) return null;
  return {
    id: row.wanted_id,
    title: row.title,
    description: row.description,
    ...wantedRefsOf(row),
    budget_minor: row.budget_minor,
    urgent: row.urgent,
    status: row.status,
    requester_student_badge: row.requester_student_badge,
    created_at: row.created_at.toISOString(),
    requester: {
      id: row.requester_id,
      display_name: row.requester_display_name,
      avatar:
        row.requester_avatar_media_id === null
          ? null
          : publicImageSet(ctx.supabaseUrl, row.requester_avatar_media_id),
      college:
        row.requester_college_id === null || row.requester_college_key === null
          ? null
          : {
              id: row.requester_college_id,
              key: row.requester_college_key,
              label_ar: row.requester_college_label_ar ?? "",
              label_en: row.requester_college_label_en,
            },
      joined_month: row.requester_joined_month,
      student_badge: row.requester_student_badge,
      rating: { count: row.requester_rating_count, average: null },
    },
    capabilities:
      row.blocked && row.can_contact
        ? { can_contact: false, can_offer: false, disabled_reason: "blocked" }
        : {
            can_contact: row.can_contact,
            can_offer: row.can_offer,
            disabled_reason: row.disabled_reason,
          },
  };
}
