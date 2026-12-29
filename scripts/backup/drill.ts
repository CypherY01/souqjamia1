// Task 8.2 (TC60, FR76, NFR08): the whole restore drill on this machine, `pnpm backup:drill`. Not in
// CI (owner condition 5). It needs the local Supabase running, and only reads from it.
//  Round 1  The local database and its public images, backed up and restored into a second, separate
//           local Supabase (scripts/second-stack.ts). Same rows in every table, same passwords.
//  Round 2  Two members are added to the second Supabase, one whose deletion was asked for 31 days
//           ago. It is backed up as souq_backup, erased, made again and restored. Then the purge
//           of task 8.1 runs before "opening": one member signs in with the old password, the old
//           session is refused, and nothing is left of the other.
// The keys are made for the run, stay in memory and are gone with it. At the end, whatever
// happened, the second Supabase, its volumes and the encrypted files are deleted.
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { assertLocalUrl, readLocalStack, type LocalStack } from "../local-supabase.ts";
import { applySecond, startSecond, stopSecond } from "../second-stack.ts";
import { roleDatabaseUrl } from "../write-local-env.ts";
import { newKeyPair } from "./age.ts";
import { BackupError, liveSource, printReport, runBackup } from "./backup.ts";
import { totalRows } from "./dump.ts";
import { purgeNow } from "./purge.ts";
import { countRows, restore } from "./restore.ts";
import { createFolderVault, type Vault } from "./vault.ts";

const EXCLUDE = "studio,postgres-meta,imgproxy,realtime";

async function query<T extends pg.QueryResultRow>(url: string, text: string, values?: unknown[]) {
  const client = new pg.Client({ connectionString: assertLocalUrl(url) });
  await client.connect();
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.end();
  }
}

function check(what: string, passed: boolean): void {
  if (!passed) throw new Error(`FAILED: ${what}`);
  console.log(`  ok  ${what}`);
}

async function timed<T>(what: string, work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  const result = await work();
  console.log(`  ${what}: ${((performance.now() - started) / 1000).toFixed(1)} seconds`);
  return result;
}

const lastMigration = async (url: string): Promise<string> =>
  (
    await query<{ version: string }>(
      url,
      "select max(version) as version from supabase_migrations.schema_migrations",
    )
  )[0]?.version ?? "";

/** One value for every member's id, email and password hash together. */
const membersDigest = async (url: string): Promise<string> =>
  (
    await query<{ digest: string }>(
      url,
      `select coalesce(md5(string_agg(id::text || email || encrypted_password, ',' order by id)), '')
         as digest from auth.users`,
    )
  )[0]?.digest ?? "";

async function auth(stack: LocalStack, path: string, body: object) {
  const response = await fetch(`${stack.apiUrl}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: stack.publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, gotrue_meta_security: { captcha_token: "XXXX.DUMMY" } }),
  });
  const answer = (await response.json()) as { refresh_token?: string; user?: { id: string } };
  return { ok: response.ok, refreshToken: answer.refresh_token, id: answer.user?.id };
}

/** Public images the database lists, and how many of them have a file in Storage. */
const imageFiles = async (url: string) =>
  (
    await query<{ listed: number; files: number }>(
      url,
      `select count(*)::int as listed, count(o.id)::int as files
         from public.media_derivative d
         left join storage.objects o on o.bucket_id = d.bucket and o.name = d.object_key
        where d.visibility = 'public' and d.deleted_at is null`,
    )
  )[0] ?? { listed: 0, files: 0 };

/** A sample of the restored images opens, with the bytes the database recorded. */
async function checkImages(stack: LocalStack): Promise<number> {
  const images = await query<{ object_key: string; sha256: Buffer }>(
    stack.dbUrl,
    `select d.object_key, d.sha256 from public.media_derivative d
       join storage.objects o on o.bucket_id = d.bucket and o.name = d.object_key
      where d.visibility = 'public' and d.deleted_at is null order by random() limit 40`,
  );
  let good = 0;
  for (const image of images) {
    const response = await fetch(
      `${stack.apiUrl}/storage/v1/object/public/media-public/${image.object_key}`,
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    if (response.ok && createHash("sha256").update(bytes).digest().equals(image.sha256)) good += 1;
  }
  check(
    `${String(good)} of ${String(images.length)} sampled images are identical`,
    good === images.length,
  );
  return good;
}

const folder = mkdtempSync(join(tmpdir(), "souq-drill-"));
const now = new Date();
const since = now.toISOString().slice(0, 10);

try {
  const [first, second] = [await newKeyPair(), await newKeyPair()];
  const recipients = [first.recipient, second.recipient];
  /**
   * The local database has rows of the integration tests that never had a file. The real backup
   * fails on them, after it saved the database; the drill checks that they alone are missing.
   */
  const backUp = async (url: string, from: LocalStack, into: Vault): Promise<void> => {
    try {
      const source = liveSource(url, from.apiUrl);
      await runBackup({ source, vault: into, recipients, since, now, report: printReport });
    } catch (error) {
      if (!(error instanceof BackupError) || error.code !== "IMAGE_UNREADABLE") throw error;
    }
  };
  const main = readLocalStack();
  const mainMigration = await lastMigration(main.dbUrl);

  console.log("\nRound 1: the local database");
  const vault = createFolderVault(join(folder, "1"));
  await timed("backup", () => backUp(main.dbUrl, main, vault));
  const stack = await timed("second Supabase started", () =>
    Promise.resolve(startSecond({ exclude: EXCLUDE, lastMigration: mainMigration })),
  );
  check("the second Supabase is another database", stack.dbUrl !== main.dbUrl);
  const target = {
    databaseUrl: stack.dbUrl,
    supabaseUrl: stack.apiUrl,
    secretKey: stack.secretKey,
  };
  const one = await timed("restore", () => restore({ vault, identity: first.identity, ...target }));
  const [before, after] = [
    await countRows(main.dbUrl, one.rows.keys()),
    await countRows(stack.dbUrl, one.rows.keys()),
  ];
  console.log(`  ${"table".padEnd(34)} before   after`);
  for (const [table, count] of before) {
    const restored = after.get(table) ?? 0;
    if (count > 0 || restored > 0) {
      console.log(
        `  ${table.padEnd(34)} ${String(count).padStart(6)}  ${String(restored).padStart(6)}`,
      );
    }
  }
  const differing = [...before].filter(([table, count]) => after.get(table) !== count);
  check(
    "every table has the same rows (app.job without the old email jobs)",
    differing.every(([table]) => table === "app.job"),
  );
  console.log(`  rows ${String(totalRows(before))} before, ${String(totalRows(after))} after`);
  check(
    "every member has the same id, email and password",
    (await membersDigest(main.dbUrl)) === (await membersDigest(stack.dbUrl)),
  );
  console.log(`  images: ${String(one.images)} restored, ${String(one.missingImages)} missing`);
  const files = await imageFiles(main.dbUrl);
  check(
    "every image that has a file came back, and only the test rows without one are missing",
    one.images === files.files && one.missingImages === files.listed - files.files,
  );
  await checkImages(stack);

  console.log("\nRound 2: a due deletion, as souq_backup");
  applySecond();
  const rolePassword = randomBytes(32).toString("base64url");
  await query(stack.dbUrl, `alter role souq_backup with password '${rolePassword}'`);
  const versions = await query<{ policy_type: string; version: string }>(
    stack.dbUrl,
    "select policy_type::text, version from app.current_policies()",
  );
  const version = (type: string) => versions.find((row) => row.policy_type === type)?.version;
  const password = randomBytes(18).toString("base64url");
  const member = async (name: string) => {
    const email = `drill-${randomBytes(8).toString("hex")}@example.test`;
    const data = {
      display_name: name,
      terms_version: version("terms"),
      privacy_version: version("privacy"),
    };
    const signed = await auth(stack, "signup", { email, password, data });
    if (!signed.ok || signed.id === undefined) throw new Error("the drill member was not created");
    return { email, id: signed.id, refreshToken: signed.refreshToken };
  };
  const stays = await member("عضو باقٍ");
  const leaves = await member("عضو راحل");
  await query(
    stack.dbUrl,
    `update public.account_control set deletion_requested_at = app.app_now() - interval '31 days'
      where user_id = $1`,
    [leaves.id],
  );
  const vault2 = createFolderVault(join(folder, "2"));
  await backUp(roleDatabaseUrl(stack.dbUrl, "souq_backup", rolePassword), stack, vault2);
  stopSecond();
  const fresh = startSecond({ exclude: EXCLUDE });
  await restore({
    vault: vault2,
    // The other key, alone.
    identity: second.identity,
    databaseUrl: fresh.dbUrl,
    supabaseUrl: fresh.apiUrl,
    secretKey: fresh.secretKey,
  });
  const pool = new pg.Pool({ connectionString: assertLocalUrl(fresh.dbUrl), max: 1 });
  const purged = await purgeNow(pool, 10_000).finally(() => pool.end());
  check("the due account came back with the backup", (purged.before.get("accounts") ?? 0) >= 1);
  check(
    "nothing is due after the purge",
    [...purged.after.values()].every((count) => count === 0),
  );
  const [row] = await query<{ users: number; name: string }>(
    fresh.dbUrl,
    `select (select count(*)::int from auth.users where id = $1 or email = $2) as users,
            (select display_name from public.profile where id = $1) as name`,
    [leaves.id, leaves.email],
  );
  check("the deleted member has no login and no name", row?.users === 0 && row.name === "عضو سابق");
  const signIn = (email: string) => auth(fresh, "token?grant_type=password", { email, password });
  check("the deleted member cannot sign in", !(await signIn(leaves.email)).ok);
  check("the other member signs in with the old password", (await signIn(stays.email)).ok);
  const old = await auth(fresh, "token?grant_type=refresh_token", {
    refresh_token: stays.refreshToken,
  });
  check("the session from before the restore is refused", !old.ok);
  console.log("\nTC60 passed.");
} catch (error) {
  console.error(`\nbackup:drill: ${error instanceof Error ? error.message : "failed"}`);
  process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
  stopSecond();
  console.log("Deleted: the second Supabase, its volumes, the encrypted files. The keys are gone.");
}
