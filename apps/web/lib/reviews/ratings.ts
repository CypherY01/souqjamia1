// Task 6.2 (FR14, TC80, DEC108 a, b): a member's rating, the count and the average (one decimal)
// of the public reviews they received as seller and buyer, from app.member_ratings() in the
// caller's transaction. One function for every page (profile, listing, wanted request), so the
// numbers agree. A hidden or deleted profile has no row: count 0, average null («بائع جديد»).
import type { Tx } from "../db/app-client.ts";

export interface Rating {
  count: number;
  average: number | null;
}

export const NO_RATING: Rating = { count: 0, average: null };

interface RatingRow {
  profile_id: string;
  rating_count: number;
  rating_average: string | null;
}

/** The ratings of the given profiles, keyed by id (absent: NO_RATING). */
export async function readRatings(tx: Tx, ids: readonly string[]): Promise<Map<string, Rating>> {
  if (ids.length === 0) return new Map();
  const result = await tx.query<RatingRow>(
    "select profile_id, rating_count, rating_average from app.member_ratings($1::uuid[])",
    [[...new Set(ids)]],
  );
  return new Map(
    result.rows.map((row) => [
      row.profile_id,
      {
        count: row.rating_count,
        average:
          row.rating_count === 0 || row.rating_average === null ? null : Number(row.rating_average),
      },
    ]),
  );
}

/** One profile's rating. */
export async function readRating(tx: Tx, id: string): Promise<Rating> {
  return (await readRatings(tx, [id])).get(id) ?? NO_RATING;
}
