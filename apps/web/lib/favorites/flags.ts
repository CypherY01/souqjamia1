// Task 4.5, item 4: ListingCard.is_favorite for the public reads (API031, API032, the home page,
// /market and /listing/{id}). app.favorite_flags() answers in the same transaction as the cards,
// for the reader only: a guest or a limited session gets no flag, and the contract leaves the
// field out for a guest ("يظهر للعضو المسجّل فقط"). The market reads themselves are unchanged.
// DEC102: the reader's own listings come back too (own), and their cards have no is_favorite, so
// no favorite control is shown on them.
import type { Tx } from "../db/app-client.ts";

export interface FavoriteFlags {
  /** The ids the reader has saved. */
  saved: Set<string>;
  /** DEC102: the ids of the reader's own listings. */
  own: Set<string>;
}

/** The flags of `ids` for the reader (at most 51, a market page). */
export async function favoriteFlags(tx: Tx, ids: readonly string[]): Promise<FavoriteFlags> {
  const flags: FavoriteFlags = { saved: new Set(), own: new Set() };
  if (ids.length === 0) return flags;
  const result = await tx.query<{ listing_id: string; own: boolean }>(
    "select listing_id, own from app.favorite_flags($1::uuid[])",
    [ids],
  );
  for (const row of result.rows) (row.own ? flags.own : flags.saved).add(row.listing_id);
  return flags;
}

/** The card's is_favorite: none for a guest (null flags) and for the reader's own listing. */
export function favoriteFieldOf(
  flags: FavoriteFlags | null,
  id: string,
): { is_favorite?: boolean } {
  if (flags === null || flags.own.has(id)) return {};
  return { is_favorite: flags.saved.has(id) };
}
