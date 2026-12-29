// Task 8.2 (TC60, DEC120): loads a backup into a NEW Supabase project that has the migrations and no
// member yet. Steps: ops/runbooks/restore.md. Nothing is written decrypted to a disk.
//  - The target must be empty: a live database is never overwritten.
//  - The data goes in as one transaction, committed only after the whole file was read and its end
//    seen. Triggers and foreign keys are off meanwhile (session_replication_role).
//  - Email jobs of the old site are removed, so nobody gets an old message.
//  - The public images go back to both buckets: the private copies of the same sizes are what
//    media.publish reads later.
import { once } from "node:events";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import pg from "pg";
import { createMediaStorage } from "../../apps/worker/src/media/storage.ts";
import { decryptBytes, decryptStream } from "./age.ts";
import { ask, askedVault, B2_VALUES, useCaFile } from "./ask.ts";
import { databaseFiles, imageName, type DatabaseFile } from "./backup.ts";
import { clientConfig, DumpReader, inParallel, startPsql, totalRows } from "./dump.ts";
import type { Vault } from "./vault.ts";

export interface RestoreOptions {
  readonly vault: Vault;
  readonly identity: string;
  readonly databaseUrl: string;
  readonly supabaseUrl: string;
  readonly secretKey: string;
  /** YYYY-MM-DD, or the newest backup. */
  readonly day?: string | undefined;
}

export interface RestoreResult {
  readonly file: DatabaseFile;
  readonly rows: ReadonlyMap<string, number>;
  readonly images: number;
  readonly missingImages: number;
}

export function chooseBackup(files: readonly DatabaseFile[], day?: string): DatabaseFile {
  const file = day === undefined ? files[0] : files.find((candidate) => candidate.day === day);
  if (file === undefined) {
    const days = [...new Set(files.map((candidate) => candidate.day))].join(", ");
    throw new Error(`No such backup. Days with a backup: ${days || "none"}.`);
  }
  return file;
}

async function withClient<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client(clientConfig(url));
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Refuses a target with members or with other migrations, and returns the tables to empty. */
async function checkTarget(client: pg.Client, migration: string): Promise<string[]> {
  const members = await client.query("select 1 from auth.users limit 1");
  if (members.rowCount !== 0) {
    throw new Error("The target database already has members. Restore into a new project only.");
  }
  const version = await client.query<{ version: string }>(
    "select max(version) as version from supabase_migrations.schema_migrations",
  );
  const found = version.rows[0]?.version;
  if (found !== migration) {
    throw new Error(
      `The backup needs the migrations up to ${migration}, and the target has ${found ?? "none"}.`,
    );
  }
  const tables = await client.query<{ name: string }>(
    `select format('%I.%I', schemaname, tablename) as name from pg_catalog.pg_tables
      where schemaname in ('public', 'app') order by 1`,
  );
  return tables.rows.map((row) => row.name);
}

/** Opens an encrypted database file: `into` gets the plain text as it passes. */
export async function readBackup(
  sealed: Buffer,
  identity: string,
  into: (plain: Readable) => Promise<void>,
): Promise<ReadonlyMap<string, number>> {
  const reader = new DumpReader();
  const gunzip = createGunzip();
  const opened = await decryptStream(Readable.from([sealed]), identity);
  opened.on("error", (error) => gunzip.destroy(error));
  gunzip.on("error", (error) => reader.destroy(error));
  await into(opened.pipe(gunzip).pipe(reader));
  if (!reader.complete) throw new Error("The backup file is cut short.");
  return reader.rows;
}

async function load(
  sealed: Buffer,
  identity: string,
  databaseUrl: string,
  tables: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const psql = startPsql(databaseUrl);
  const { stdin, stderr } = psql;
  if (stdin === null || stderr === null) throw new Error("psql did not start");
  let message = "";
  stderr.on("data", (chunk: Buffer) => {
    message += chunk.toString();
  });
  stdin.on("error", () => undefined); // psql stopped: its exit code says so below.
  const closed = once(psql, "close").then(([code]) => code as number | null);
  const write = async (chunk: string | Buffer): Promise<void> => {
    if (psql.exitCode !== null) throw new Error("psql stopped");
    if (!stdin.write(chunk)) await Promise.race([once(stdin, "drain"), closed]);
  };
  try {
    await write(
      `begin; set local session_replication_role = replica; truncate ${tables.join(", ")};\n`,
    );
    const rows = await readBackup(sealed, identity, async (plain) => {
      for await (const chunk of plain) await write(chunk as Buffer);
    });
    stdin.end(
      "delete from app.job where kind = 'email.send' and status in ('queued', 'running');\ncommit;\n",
    );
    if ((await closed) !== 0) throw new Error("psql failed");
    return rows;
  } catch (error) {
    // A half-read file never gets its commit: the transaction ends with the connection.
    psql.kill();
    const detail = /ERROR:\s+\w{5}/.exec(message)?.[0] ?? "";
    throw new Error(`The data was not loaded; the target is unchanged. ${detail}`.trim(), {
      cause: error,
    });
  }
}

export function countRows(
  databaseUrl: string,
  tables: Iterable<string>,
): Promise<ReadonlyMap<string, number>> {
  return withClient(databaseUrl, async (client) => {
    const counts = new Map<string, number>();
    for (const table of tables) {
      const result = await client.query<{ n: number }>(`select count(*)::int as n from ${table}`);
      counts.set(table, result.rows[0]?.n ?? 0);
    }
    return counts;
  });
}

export async function restore(options: RestoreOptions): Promise<RestoreResult> {
  const { vault, identity, databaseUrl } = options;
  const files = await vault.list();
  const file = chooseBackup(databaseFiles(files), options.day);
  const tables = await withClient(databaseUrl, (client) => checkTarget(client, file.migration));
  const rows = await load(await vault.get(file), identity, databaseUrl, tables);

  // app.job lost its email jobs above; every other table has exactly what the file had.
  const loaded = await countRows(databaseUrl, rows.keys());
  for (const [table, expected] of rows) {
    if (table !== "app.job" && loaded.get(table) !== expected) {
      throw new Error(
        `${table} has ${String(loaded.get(table))} rows, expected ${String(expected)}.`,
      );
    }
  }

  const keys = await withClient(databaseUrl, async (client) => {
    const result = await client.query<{ object_key: string }>(
      `select object_key from public.media_derivative
        where visibility = 'public' and deleted_at is null order by 1`,
    );
    return result.rows.map((row) => row.object_key);
  });
  const stored = new Map(files.map((entry) => [entry.name, entry]));
  const storage = createMediaStorage(
    { url: options.supabaseUrl, secretKey: options.secretKey },
    new AbortController().signal,
  );
  let images = 0;
  await inParallel(keys, async (key) => {
    const image = stored.get(imageName(key));
    if (image === undefined) return;
    const bytes = await decryptBytes(await vault.get(image), identity);
    for (const bucket of ["media-private", "media-public"]) {
      await storage.upload(bucket, key, bytes, "image/webp");
    }
    images += 1;
  });
  return { file, rows, images, missingImages: keys.length - images };
}

if (import.meta.main) {
  try {
    const day = process.argv.find((arg) => arg.startsWith("--day="))?.slice(6);
    const values = await ask([
      ...B2_VALUES,
      "databaseUrl",
      "caFile",
      "supabaseUrl",
      "secretKey",
      "privateKey",
    ]);
    useCaFile(values.caFile);
    const started = Date.now();
    const { databaseUrl, supabaseUrl, secretKey, privateKey: identity } = values;
    const vault = askedVault(values);
    const result = await restore({ vault, identity, databaseUrl, supabaseUrl, secretKey, day });
    for (const [table, count] of result.rows) console.log(`${table.padEnd(36)} ${String(count)}`);
    const hours = (started - result.file.uploadedAt.getTime()) / 3_600_000;
    const minutes = (Date.now() - started) / 60_000;
    console.log(`Rows: ${String(totalRows(result.rows))}`);
    console.log(
      `Images: ${String(result.images)} restored, ${String(result.missingImages)} missing`,
    );
    console.log(`Age of the backup: ${hours.toFixed(1)} hours`);
    console.log(`Time to load it: ${minutes.toFixed(1)} minutes`);
    console.log("OK. NEXT: pnpm backup:purge, before the site opens.");
  } catch (error) {
    console.error(`backup:restore: ${error instanceof Error ? error.message : "failed"}`);
    process.exitCode = 1;
  }
}
