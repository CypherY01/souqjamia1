// Task 8.2 (DEC120): souq_backup signs in by itself, reads every table and writes nothing.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { liveSource } from "../../scripts/backup/backup.ts";
import { roleDatabaseUrl } from "../../scripts/write-local-env.ts";
import { dbPool } from "./_harness/db.ts";

let client: pg.Client;
let url: string;

beforeAll(async () => {
  const password = randomBytes(32).toString("base64url");
  await dbPool().query(`alter role souq_backup with password '${password}'`);
  url = roleDatabaseUrl(inject("dbUrl"), "souq_backup", password);
  client = new pg.Client({ connectionString: url });
  await client.connect();
});
afterAll(async () => {
  await client.end();
  await dbPool().query("alter role souq_backup with password null");
});

describe("DEC120: the backup role", () => {
  it("has no power beyond reading", async () => {
    const role = await client.query(
      `select rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,
              array(select r.rolname::text from pg_auth_members m join pg_roles r on r.oid = m.roleid
                     where m.member = u.oid) as member_of
         from pg_roles u where rolname = current_user`,
    );
    expect(role.rows).toEqual([
      {
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolreplication: false,
        rolbypassrls: true,
        member_of: ["pg_read_all_data"],
      },
    ]);
  });

  it("reads every table of public, app and auth", async () => {
    const tables = await client.query<{ name: string; readable: boolean }>(
      `select format('%I.%I', schemaname, tablename) as name,
              has_table_privilege(format('%I.%I', schemaname, tablename), 'select') as readable
         from pg_tables where schemaname in ('public', 'app', 'auth')`,
    );
    expect(tables.rows.length).toBeGreaterThan(40);
    expect(tables.rows.filter((row) => !row.readable)).toEqual([]);
    const source = liveSource(url, inject("stack").apiUrl);
    expect(await source.migration()).toMatch(/^\d{14}$/);
    await expect(source.imageKeys()).resolves.toBeInstanceOf(Array);
  });

  it("writes to no table and runs no app function, even outside its read-only default", async () => {
    const powers = await client.query<{ tables: string; functions: string }>(
      `select (select count(*) from pg_tables
                where schemaname in ('public', 'app', 'auth', 'storage')
                  and has_table_privilege(format('%I.%I', schemaname, tablename),
                        'insert, update, delete, truncate'))::text as tables,
              (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'app' and has_function_privilege(p.oid, 'execute'))::text as functions`,
    );
    expect(powers.rows).toEqual([{ tables: "0", functions: "0" }]);
    await expect(client.query("delete from public.message")).rejects.toMatchObject({
      code: "25006",
    });
    await client.query("set default_transaction_read_only = off");
    for (const text of [
      "delete from public.message",
      "update auth.users set email = null",
      "insert into app.job (kind) values ('x')",
      "create table public.planted (id int)",
    ]) {
      await expect(client.query(text)).rejects.toMatchObject({ code: "42501" });
    }
  });
});
