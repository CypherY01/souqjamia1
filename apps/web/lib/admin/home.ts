// Task m3 (DEC117 d and m): the admin panel's numbers (app.admin_home_counts), each what the staff
// member may open, and whether an active moderator exists: only then does the panel show who a
// case is assigned to. Framework-free, so integration tests run it as is.
import type { ContentType } from "@souq/domain";
import type { Tx } from "../db/app-client.ts";

export interface AdminHomeCounts {
  openReports: number;
  /** Suspended now; banned accounts are not counted. */
  suspended: number;
  hidden: Record<ContentType, number>;
  moderatorActive: boolean;
}

export async function adminHomeCounts(tx: Tx): Promise<AdminHomeCounts> {
  const result = await tx.query<{
    open_reports: number;
    suspended: number;
    hidden_listings: number;
    hidden_wanted: number;
    hidden_reviews: number;
    moderator_active: boolean;
  }>(
    `select open_reports, suspended, hidden_listings, hidden_wanted, hidden_reviews,
            moderator_active
       from app.admin_home_counts()`,
  );
  const row = result.rows[0];
  return {
    openReports: row?.open_reports ?? 0,
    suspended: row?.suspended ?? 0,
    hidden: {
      listing: row?.hidden_listings ?? 0,
      wanted: row?.hidden_wanted ?? 0,
      review: row?.hidden_reviews ?? 0,
    },
    moderatorActive: row?.moderator_active ?? false,
  };
}
