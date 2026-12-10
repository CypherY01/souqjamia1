// Task 4.2 (plan/task-4.2.md): API030, the public pick lists, through the server's own code
// (lib/catalog.ts) as souq_web. FR08, FR20, BR03, DEC77, DEC96.
// Needs `pnpm db:start` and applied migrations; run with `pnpm test:integration`.
import { afterAll, describe, expect, it } from "vitest";
import { enums } from "@souq/domain";
import type { Identity } from "../../apps/web/lib/auth/identity.ts";
import { loadCatalog } from "../../apps/web/lib/catalog.ts";
import { closeDb, dbPool } from "./_harness/db.ts";
import { memberIdentity } from "./_harness/sessions.ts";
import { trace } from "./_harness/storage.ts";
import { signUpMember } from "./_harness/users.ts";
import { webDb } from "./_harness/web.ts";

const db = webDb();

afterAll(async () => {
  await db.end();
  await closeDb();
});

function asCaller(identity: Identity | null, sql: string): Promise<unknown[]> {
  return db.withActor(identity?.claims ?? null, trace(), async (tx) => (await tx.query(sql)).rows);
}

const CATEGORIES = "select id, key, label_ar, label_en from app.active_categories()";

describe("API030: the active categories and colleges (DEC96: no meeting points)", () => {
  it("BR03 the seven categories are there in every environment, in display order", async () => {
    const catalog = await loadCatalog(db, trace());
    expect(catalog.categories.map((category) => category.key)).toEqual([...enums.CategoryKey]);
    expect(catalog.categories[0]).toMatchObject({ label_ar: "الكتب والدراسة" });
    expect(Object.keys(catalog).sort()).toEqual(["categories", "colleges"]);
    expect(catalog.colleges.length).toBeGreaterThan(0);
  });

  it("DEC77 app.active_categories(): a member gets the same public rows as a guest", async () => {
    const member = await signUpMember();
    const { identity } = await memberIdentity(member);
    expect(await asCaller(identity, CATEGORIES)).toEqual(await asCaller(null, CATEGORIES));
  });

  it("DEC77 app.active_categories(): a guest reads the active categories only", async () => {
    const rows = (await asCaller(null, CATEGORIES)) as { key: string }[];
    expect(rows.map((row) => row.key)).toEqual(
      (
        await dbPool().query<{ key: string }>(
          "select key::text from public.category where is_active order by display_order",
        )
      ).rows.map((row) => row.key),
    );
  });

  it("DEC96 no meetup or meeting-point object remains", async () => {
    // pg_catalog (not information_schema, which hides what the role may not use).
    const names = async (sql: string) =>
      (await dbPool().query<{ name: string }>(sql)).rows.map((row) => row.name);
    expect(
      await names(
        `select n.nspname || '.' || c.relname as name
           from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
          where c.relname in ('meetup', 'meeting_point')`,
      ),
    ).toEqual([]);
    expect(
      await names(
        `select c.relname || '.' || a.attname as name
           from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid
          where c.oid in ('public.listing'::regclass, 'public.wanted_request'::regclass)
            and a.attname = 'location_id' and not a.attisdropped`,
      ),
    ).toEqual([]);
    expect(
      await names(
        `select t.typname || '.' || e.enumlabel as name
           from pg_catalog.pg_enum e join pg_catalog.pg_type t on t.oid = e.enumtypid
          where t.typname in ('message_type', 'notification_context_type')
            and e.enumlabel = 'meetup'`,
      ),
    ).toEqual([]);
    expect(
      await names(
        `select typname as name from pg_catalog.pg_type
          where typname in ('meetup_status', 'meetup_cancel_reason', 'meeting_point_kind')`,
      ),
    ).toEqual([]);
    expect(
      await names(
        `select n.nspname || '.' || p.proname as name
           from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
          where p.proname like '%meetup%' or p.proname like '%meeting_point%'`,
      ),
    ).toEqual([]);
    expect(
      await names(
        "select event_type as name from app.notification_event where event_type like 'meetup.%'",
      ),
    ).toEqual([]);
  });
});
