// Task 8.2 (FR76, DEC42, DEC120): the daily backup, run by a private GitHub repository
// (ops/backup/backup.yml). It reads the database as souq_backup, encrypts in memory, and uploads:
//   db/<UTC time>_<last migration>.sql.gz.age     the data of public, app and auth
//   media/<media id>/<variant>.webp.age           each public image, once
// Then it checks the result and tells Healthchecks. It logs counts, sizes and codes only.
// A failure leaves exit code 1 (GitHub writes to the owner) and a failure signal; a run that never
// happened leaves no signal at all, and Healthchecks writes to the owner.
import { once } from "node:events";
import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { createGzip } from "node:zlib";
import pg from "pg";
import { databaseTlsReady } from "../../packages/domain/src/database-url.ts";
import { assertRecipients, encryptBytes, encryptStream } from "./age.ts";
import {
  clientConfig,
  DumpReader,
  inParallel,
  isLocalDatabase,
  startDump,
  totalRows,
} from "./dump.ts";
import { createB2Vault, VaultError, type Vault, type VaultFile } from "./vault.ts";

export type BackupCode =
  | "DUMP_FAILED"
  | "DUMP_INCOMPLETE"
  | "UPLOAD_INCOMPLETE"
  | "SIZE_DROPPED"
  | "IMAGE_UNREADABLE"
  | "IMAGES_DROPPED"
  | "PREVIOUS_MISSING";

export class BackupError extends Error {
  override name = "BackupError";
  readonly code: BackupCode;
  constructor(code: BackupCode) {
    super(code);
    this.code = code;
  }
}

export interface BackupSource {
  /** The last applied migration, 14 digits: a restore needs the same tables. */
  migration(): Promise<string>;
  /** The keys of the public image copies, `<media id>/<variant>.webp`. */
  imageKeys(): Promise<string[]>;
  dump(): { readonly output: Readable; readonly exit: Promise<number | null> };
  /** The image, or null when it is gone. */
  image(key: string): Promise<Buffer | null>;
}

export type Report = (event: string, fields: Record<string, number | string>) => void;

export interface BackupOptions {
  readonly source: BackupSource;
  readonly vault: Vault;
  readonly recipients: readonly string[];
  /** The first day (UTC, YYYY-MM-DD) whose backup must exist. */
  readonly since: string;
  readonly now: Date;
  readonly report: Report;
  /**
   * A full new copy, by hand only: a second database file of the day, and every image encrypted
   * again. After a change of keys, what is already stored opens with the old keys only.
   */
  readonly full?: boolean;
}

/** The lifecycle rule hides a database file after four days, so the three before today are due. */
const PREVIOUS_DAYS = 3;
const DAY_MS = 86_400_000;
const DB_NAME = /^db\/(\d{4}-\d{2}-\d{2})T\d{6}Z_(\d{14})\.sql\.gz\.age$/;

export interface DatabaseFile extends VaultFile {
  readonly day: string;
  readonly migration: string;
}

/** The database files of a vault, newest first. */
export function databaseFiles(files: readonly VaultFile[]): DatabaseFile[] {
  return files
    .flatMap((file) => {
      const [, day, migration] = DB_NAME.exec(file.name) ?? [];
      return day === undefined || migration === undefined ? [] : [{ ...file, day, migration }];
    })
    .sort((a, b) => (a.name < b.name ? 1 : -1));
}

export const imageName = (key: string): string => `media/${key}.age`;

export function databaseName(now: Date, migration: string): string {
  const time = now.toISOString().slice(0, 19).replaceAll(":", "");
  return `db/${time}Z_${migration}.sql.gz.age`;
}

/** Many images gone at once is a sign of a defect, not of members: then nothing is hidden. */
export function dropsTooMany(gone: number, kept: number): boolean {
  return gone > 20 && gone > kept;
}

async function backUpImages(options: BackupOptions): Promise<void> {
  const { source, vault, recipients, report, full = false } = options;
  const keys = await source.imageKeys();
  const wanted = new Set(keys.map(imageName));
  const stored = (await vault.list()).filter(
    (file) => file.name.startsWith("media/") && !file.hidden,
  );
  const names = new Set(stored.map((file) => file.name));
  const missed: string[] = [];
  let added = 0;
  await inParallel(
    keys.filter((key) => full || !names.has(imageName(key))),
    async (key) => {
      const image = await source.image(key);
      if (image === null) {
        missed.push(key);
        return;
      }
      await vault.put(imageName(key), await encryptBytes(image, recipients));
      added += 1;
    },
  );
  const gone = stored.filter((file) => !wanted.has(file.name));
  const kept = stored.length - gone.length;
  const tooMany = dropsTooMany(gone.length, kept);
  if (!tooMany) await inParallel(gone, (file) => vault.hide(file.name));
  report("backup.images", { added, kept, gone: gone.length });
  if (tooMany) throw new BackupError("IMAGES_DROPPED");
  if (missed.length > 0) {
    // An image a member removed meanwhile is fine; one the database still lists is not.
    const still = new Set(await source.imageKeys());
    if (missed.some((key) => still.has(key))) throw new BackupError("IMAGE_UNREADABLE");
  }
}

async function backUpDatabase(options: BackupOptions): Promise<void> {
  const { source, vault, recipients, report, now } = options;
  const name = databaseName(now, await source.migration());
  const { output, exit } = source.dump();
  const reader = new DumpReader();
  const gzip = createGzip();
  output.on("error", () => reader.destroy(new BackupError("DUMP_FAILED")));
  reader.on("error", (error) => gzip.destroy(error));
  const sealed = await buffer(await encryptStream(output.pipe(reader).pipe(gzip), recipients));
  if ((await exit) !== 0) throw new BackupError("DUMP_FAILED");
  if (!reader.complete) throw new BackupError("DUMP_INCOMPLETE");
  await vault.put(name, sealed);
  const uploaded = (await vault.list()).find((file) => file.name === name);
  if (uploaded === undefined || uploaded.hidden || uploaded.size !== sealed.length) {
    throw new BackupError("UPLOAD_INCOMPLETE");
  }
  report("backup.database", {
    tables: reader.rows.size,
    rows: totalRows(reader.rows),
    bytes: sealed.length,
  });
}

/**
 * Owner condition 1: the backups of the days before are there and not hidden. And the newest is
 * not less than half of the one before it.
 */
export function checkStored(files: readonly VaultFile[], since: string, now: Date): void {
  const visible = databaseFiles(files).filter((file) => !file.hidden);
  for (let back = 1; back <= PREVIOUS_DAYS; back += 1) {
    const day = new Date(now.getTime() - back * DAY_MS).toISOString().slice(0, 10);
    if (day >= since && !visible.some((file) => file.day === day)) {
      throw new BackupError("PREVIOUS_MISSING");
    }
  }
  const [latest, previous] = visible;
  if (latest !== undefined && previous !== undefined && latest.size < previous.size / 2) {
    throw new BackupError("SIZE_DROPPED");
  }
}

/** One day's backup. A second run of the same day makes up for a failed or missed first one. */
export async function runBackup(options: BackupOptions): Promise<void> {
  const { vault, since, now, report, full = false } = options;
  const today = now.toISOString().slice(0, 10);
  let imageFailure: unknown;
  // Images already stored are skipped (unless `full`), and a failed image never costs the day's database.
  await backUpImages(options).catch((error: unknown) => {
    imageFailure = error;
  });
  const done = databaseFiles(await vault.list()).some((file) => file.day === today && !file.hidden);
  if (done && !full) {
    report("backup.database_already_done", {});
  } else await backUpDatabase(options);
  if (imageFailure !== undefined) throw imageFailure as Error;
  checkStored(await vault.list(), since, now);
}

/** Reads the live database and its public images. No Supabase key: the images are public. */
export function liveSource(databaseUrl: string, supabaseUrl: string): BackupSource {
  async function column(text: string): Promise<string[]> {
    const client = new pg.Client({ ...clientConfig(databaseUrl), application_name: "souq-backup" });
    await client.connect();
    try {
      await client.query("set default_transaction_read_only = on");
      return (await client.query<{ value: string }>(text)).rows.map((row) => row.value);
    } finally {
      await client.end();
    }
  }
  return {
    async migration() {
      const [version] = await column(
        "select max(version) as value from supabase_migrations.schema_migrations",
      );
      if (version === undefined) throw new Error("no migrations");
      return version;
    },
    imageKeys: () =>
      column(
        `select object_key as value from public.media_derivative
          where visibility = 'public' and deleted_at is null order by object_key`,
      ),
    dump() {
      const child = startDump(databaseUrl);
      if (child.stdout === null) throw new BackupError("DUMP_FAILED");
      // pg_dump's messages are dropped: they can name the host and the user.
      child.stderr?.resume();
      child.stdin?.end();
      const exit = once(child, "close").then(([code]) => code as number | null);
      return { output: child.stdout, exit };
    },
    async image(key) {
      const response = await fetch(`${supabaseUrl}/storage/v1/object/public/media-public/${key}`, {
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      await response.body?.cancel();
      return null;
    },
  };
}

/** Owner condition 4: the key in GitHub is souq_backup's, never postgres's. */
export function assertBackupRole(databaseUrl: string): void {
  const [role] = decodeURIComponent(new URL(databaseUrl).username).split(".");
  if (!isLocalDatabase(databaseUrl) && role !== "souq_backup") {
    throw new Error("BACKUP_DATABASE_URL must use the souq_backup role (DEC120).");
  }
}

export const printReport: Report = (event, fields) => {
  console.log(JSON.stringify({ event, ...fields }));
};

/** What may be said about a failure: our own code, or the kind of the error. Never its text. */
export function failureCode(error: unknown): string {
  if (error instanceof BackupError) return error.code;
  if (error instanceof VaultError) return `B2_${String(error.status)}`;
  if (error instanceof SettingError) return error.message;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]{3,40}$/.test(code) ? code : "UNEXPECTED";
}

/** Names the setting, never its value. */
class SettingError extends Error {}

function setting(name: string, valid: (value: string) => boolean = (value) => value !== "") {
  const value = process.env[name]?.trim() ?? "";
  if (!valid(value)) throw new SettingError(`${name} is missing or wrong`);
  return value;
}

if (import.meta.main) {
  let signal: string | undefined;
  try {
    signal = setting("HEALTHCHECK_URL", (value) => value.startsWith("https://"));
    const databaseUrl = setting("BACKUP_DATABASE_URL", (value) => URL.canParse(value));
    const recipients = [setting("BACKUP_PUBLIC_KEY_1"), setting("BACKUP_PUBLIC_KEY_2")];
    const supabaseUrl = setting("BACKUP_SUPABASE_URL", (value) => URL.canParse(value));
    const since = setting("BACKUP_SINCE", (value) => /^\d{4}-\d{2}-\d{2}$/.test(value));
    // Empty on the daily schedule: only the box of a run by hand sets it.
    const full = setting("BACKUP_FULL", (value) => ["", "true", "false"].includes(value));
    assertRecipients(recipients);
    assertBackupRole(databaseUrl);
    if (!databaseTlsReady(databaseUrl, process.env.DATABASE_CA_CERT)) {
      throw new SettingError("DATABASE_CA_CERT is missing or wrong");
    }
    await runBackup({
      source: liveSource(databaseUrl, new URL(supabaseUrl).origin),
      vault: createB2Vault({
        keyId: setting("B2_KEY_ID"),
        key: setting("B2_KEY"),
        bucketId: setting("B2_BUCKET_ID"),
      }),
      recipients,
      since,
      now: new Date(),
      report: printReport,
      full: full === "true",
    });
    const answer = await fetch(signal, { signal: AbortSignal.timeout(15_000) });
    if (!answer.ok) throw new SettingError("HEALTHCHECK_URL refused the success signal");
    printReport("backup.done", {});
  } catch (error) {
    printReport("backup.failed", { code: failureCode(error) });
    if (signal !== undefined) {
      await fetch(`${signal}/fail`, { signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
    }
    process.exitCode = 1;
  }
}
