// API030 (task 4.2, FR08, FR20, FR55, DEC96): the active pick lists, public. Categories are the
// seven of the migration in every environment; colleges come from the owner's G02 list, so they
// may be empty. Meeting points left Phase 1 with DEC96. Framework-free, so integration tests run
// it as is.
import type { AppDb } from "./db/app-client.ts";

/** The contract's CatalogRef. */
export interface CatalogRef {
  id: string;
  key: string;
  label_ar: string;
  label_en: string | null;
}

/** The contract's Catalog. */
export interface Catalog {
  categories: CatalogRef[];
  colleges: CatalogRef[];
}

/** One read for the two lists, in display order, active rows only. */
export function loadCatalog(db: AppDb, traceId: string): Promise<Catalog> {
  return db.withActor(null, traceId, async (tx) => {
    const categories = await tx.query<CatalogRef>(
      "select id, key::text as key, label_ar, label_en from app.active_categories()",
    );
    const colleges = await tx.query<CatalogRef>(
      "select id, key, label_ar, label_en from app.active_colleges()",
    );
    return {
      categories: categories.rows,
      colleges: colleges.rows,
    };
  });
}
