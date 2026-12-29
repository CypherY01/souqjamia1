// Task 8.2 (DEC120): the small backup tests of CI. The full drill (TC60) is `pnpm backup:drill`,
// local only. Every value here is made at run time.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  assertRecipients,
  decryptBytes,
  encryptBytes,
  newKeyPair,
  type KeyPair,
} from "../../scripts/backup/age.ts";
import {
  assertBackupRole,
  BackupError,
  checkStored,
  databaseFiles,
  databaseName,
  dropsTooMany,
  failureCode,
  runBackup,
  type BackupSource,
} from "../../scripts/backup/backup.ts";
import { DumpReader } from "../../scripts/backup/dump.ts";
import { readBackup } from "../../scripts/backup/restore.ts";
import {
  createB2Vault,
  createFolderVault,
  type Vault,
  type VaultFile,
} from "../../scripts/backup/vault.ts";
import { verifyBackup } from "../../scripts/backup/verify.ts";
import { secondConfig } from "../../scripts/second-stack.ts";

const NOW = new Date("2027-01-10T00:17:00Z");
const TODAY = "2027-01-10";
const MIGRATION = "20261229090000";
const EMAIL = "someone@example.test";
const IMAGE = "11111111-1111-4111-8111-111111111111/w600.webp";
const DUMP = [
  "SET statement_timeout = 0;",
  "COPY public.message (id, body) FROM stdin;",
  "1\thello",
  "2\tCOPY public.fake (id) FROM stdin;",
  "\\.",
  "COPY auth.users (id, email) FROM stdin;",
  `1\t${EMAIL}`,
  "\\.",
  "-- PostgreSQL database dump complete",
  "",
].join("\n");

let keys: [KeyPair, KeyPair];
let folder: string;
let vault: Vault;
let logged: string[];

beforeAll(async () => {
  keys = [await newKeyPair(), await newKeyPair()];
});
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "souq-backup-test-"));
  vault = createFolderVault(folder);
  logged = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function source(changes: { dump?: string; exit?: number; keys?: string[]; image?: Buffer | null }) {
  const made: BackupSource = {
    migration: () => Promise.resolve(MIGRATION),
    imageKeys: () => Promise.resolve(changes.keys ?? [IMAGE]),
    dump: () => ({
      output: Readable.from([Buffer.from(changes.dump ?? DUMP)]),
      exit: Promise.resolve(changes.exit ?? 0),
    }),
    image: () =>
      Promise.resolve(changes.image === undefined ? Buffer.from("image") : changes.image),
  };
  return made;
}

const run = (
  changes: Parameters<typeof source>[0] = {},
  into = vault,
  since = TODAY,
  more: { recipients?: string[]; now?: Date; full?: boolean } = {},
) =>
  runBackup({
    source: source(changes),
    vault: into,
    recipients: keys.map((pair) => pair.recipient),
    since,
    now: NOW,
    report: (event, fields) => logged.push(JSON.stringify({ event, ...fields })),
    ...more,
  });

const stored = (day: string, size = 1000, hidden = false): VaultFile => ({
  id: day,
  name: databaseName(new Date(`${day}T00:17:00Z`), MIGRATION),
  size,
  uploadedAt: new Date(`${day}T00:17:00Z`),
  hidden,
});

describe("DEC120 b: encryption", () => {
  it("TC60 the file is unreadable without a key, and each key alone opens it", async () => {
    await run();
    const [file] = databaseFiles(await vault.list());
    if (file === undefined) throw new Error("no file");
    const sealed = await vault.get(file);
    expect(sealed.toString("latin1")).not.toContain(EMAIL);
    for (const pair of keys) {
      let plain = "";
      const rows = await readBackup(sealed, pair.identity, async (stream) => {
        for await (const chunk of stream) plain += String(chunk);
      });
      expect(plain).toBe(DUMP);
      expect([...rows]).toEqual([
        ["public.message", 2],
        ["auth.users", 1],
      ]);
    }
    const stranger = await newKeyPair();
    await expect(decryptBytes(sealed, stranger.identity)).rejects.toThrow();
  });

  it("a cut or changed file does not open", async () => {
    const recipients = keys.map((pair) => pair.recipient);
    const sealed = await encryptBytes(Buffer.from(DUMP), recipients);
    await expect(decryptBytes(sealed.subarray(0, -10), keys[0].identity)).rejects.toThrow();
    const changed = Buffer.from(sealed);
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    await expect(decryptBytes(changed, keys[0].identity)).rejects.toThrow();
  });

  it("refuses a private key, one key, or the same key twice", () => {
    const [first, second] = keys;
    expect(() => {
      assertRecipients([first.identity, second.recipient]);
    }).toThrow(/private key/);
    expect(() => {
      assertRecipients([first.recipient]);
    }).toThrow();
    expect(() => {
      assertRecipients([first.recipient, first.recipient]);
    }).toThrow();
  });
});

describe("DEC120 e: a backup that is not whole fails", () => {
  it("pg_dump failed", async () => {
    await expect(run({ exit: 1 })).rejects.toThrow("DUMP_FAILED");
    expect(databaseFiles(await vault.list())).toEqual([]);
  });

  it("the dump was cut before its end", async () => {
    await expect(run({ dump: DUMP.slice(0, 120) })).rejects.toThrow("DUMP_INCOMPLETE");
    expect(databaseFiles(await vault.list())).toEqual([]);
  });

  it("the upload was cut", async () => {
    const cutting: Vault = {
      ...vault,
      put: (name, data) => vault.put(name, data.subarray(0, data.length - 1)),
    };
    await expect(run({}, cutting)).rejects.toThrow("UPLOAD_INCOMPLETE");
  });

  it("an image the database lists cannot be read; the database is saved all the same", async () => {
    await expect(run({ image: null })).rejects.toThrow("IMAGE_UNREADABLE");
    expect(databaseFiles(await vault.list())).toHaveLength(1);
  });

  it("a backup of the days before is missing or hidden (owner condition 1)", () => {
    const days = ["2027-01-10", "2027-01-09", "2027-01-08", "2027-01-07"];
    const all = days.map((day) => stored(day));
    expect(() => {
      checkStored(all, "2027-01-01", NOW);
    }).not.toThrow();
    for (const day of days.slice(1)) {
      const hidden = all.map((file) => (file.id === day ? { ...file, hidden: true } : file));
      const missing = all.filter((file) => file.id !== day);
      for (const files of [hidden, missing]) {
        expect(() => {
          checkStored(files, "2027-01-01", NOW);
        }).toThrow("PREVIOUS_MISSING");
      }
    }
    // Before the first backup, nothing is expected.
    expect(() => {
      checkStored(all.slice(0, 1), TODAY, NOW);
    }).not.toThrow();
  });

  it("the file is less than half of the one before", () => {
    const files = [stored("2027-01-10", 499), stored("2027-01-09", 1000)];
    expect(() => {
      checkStored(files, "2027-01-09", NOW);
    }).toThrow("SIZE_DROPPED");
  });

  it("many images gone at once hide nothing", async () => {
    const many = Array.from({ length: 30 }, (_, index) => `${String(index)}/w600.webp`);
    await run({ keys: many });
    expect(dropsTooMany(30, 0)).toBe(true);
    expect(dropsTooMany(20, 0)).toBe(false);
    await expect(run({ keys: [] })).rejects.toThrow("IMAGES_DROPPED");
    expect((await vault.list()).filter((file) => file.hidden)).toEqual([]);
  });
});

describe("the daily run", () => {
  it("a second run of the day adds nothing, and a removed image is hidden", async () => {
    await run({ keys: [IMAGE, "2/w600.webp"] });
    const names = (await vault.list()).map((file) => file.name);
    await run({ keys: [IMAGE] });
    const after = await vault.list();
    expect(after.map((file) => file.name)).toEqual(names);
    expect(after.filter((file) => file.hidden).map((file) => file.name)).toEqual([
      "media/2/w600.webp.age",
    ]);
  });

  it("logs and failure codes carry no member data, key or address", async () => {
    await run();
    await run({ dump: DUMP.slice(0, 120) }, createFolderVault(join(folder, "b"))).catch(
      (error: unknown) => logged.push(failureCode(error)),
    );
    const leak = new Error(`password failed for ${EMAIL}`);
    logged.push(failureCode(leak), failureCode(Object.assign(leak, { code: "28P01" })));
    const text = logged.join("\n");
    expect(text).toContain("backup.database");
    expect(text).toContain("DUMP_INCOMPLETE");
    for (const secret of [EMAIL, "hello", IMAGE, "AGE-SECRET", ...keys.map((k) => k.recipient)]) {
      expect(text).not.toContain(secret);
    }
  });

  it("the hosted address must be souq_backup's, never postgres's (owner condition 4)", () => {
    const address = (user: string) => `postgresql://${user}:x@pooler.example.test:5432/postgres`;
    expect(() => {
      assertBackupRole(address("postgres.project"));
    }).toThrow(/souq_backup/);
    expect(() => {
      assertBackupRole(address("souq_backup.project"));
    }).not.toThrow();
  });

  it("the dump reader counts rows whatever the size of the pieces", () => {
    for (const size of [1, 7, 4096]) {
      const reader = new DumpReader();
      reader.resume();
      const bytes = Buffer.from(DUMP);
      for (let at = 0; at < bytes.length; at += size) reader.write(bytes.subarray(at, at + size));
      expect(reader.rows.get("public.message")).toBe(2);
      expect(reader.rows.has("public.fake")).toBe(false);
      expect(reader.complete).toBe(true);
    }
  });

  it("the second Supabase has another name and other ports", () => {
    const config = secondConfig(
      'project_id = "souqjamia1"\n[db]\nport = 54322\nshadow_port = 54320',
    );
    expect(config).not.toMatch(/\b54\d{3}\b|"souqjamia1"/);
    expect(config).toContain("port = 55322");
  });
});

describe("a full new copy after a change of keys (owner review of 8.2)", () => {
  const images = [IMAGE, "2/w600.webp", "3/w150.webp"];
  const later = new Date(NOW.getTime() + 3_600_000);
  let fresh: [KeyPair, KeyPair];
  beforeAll(async () => {
    fresh = [await newKeyPair(), await newKeyPair()];
  });
  const change = (full?: boolean) =>
    run({ keys: images }, vault, TODAY, {
      recipients: fresh.map((pair) => pair.recipient),
      now: later,
      ...(full === undefined ? {} : { full }),
    });
  const contents = async () => {
    const files = await vault.list();
    return Promise.all(files.map(async (file) => [file.name, await vault.get(file)] as const));
  };
  const imageFiles = async () =>
    (await vault.list()).filter((file) => file.name.startsWith("media/"));

  it("with the option, the database and every image open with each new key alone", async () => {
    await run({ keys: images });
    await change(true);
    const [newest, first] = databaseFiles(await vault.list());
    if (newest === undefined || first === undefined) throw new Error("two files expected");
    expect(newest.name).toBe(databaseName(later, MIGRATION));
    expect(await imageFiles()).toHaveLength(images.length);
    for (const { identity } of fresh) {
      const rows = await readBackup(await vault.get(newest), identity, (plain) =>
        finished(plain.resume()),
      );
      expect(rows.get("auth.users")).toBe(1);
      for (const file of await imageFiles()) {
        expect((await decryptBytes(await vault.get(file), identity)).toString()).toBe("image");
      }
    }
    for (const { identity } of keys) {
      await expect(decryptBytes(await vault.get(newest), identity)).rejects.toThrow();
      for (const file of await imageFiles()) {
        await expect(decryptBytes(await vault.get(file), identity)).rejects.toThrow();
      }
    }
  });

  it("without the option, what is stored stays as it was", async () => {
    await run({ keys: images });
    const before = await contents();
    await change();
    await change(false);
    expect(await contents()).toEqual(before);
    expect(logged.filter((line) => line.includes("already_done"))).toHaveLength(2);
  });

  it("backup:verify opens the oldest and the newest image, and says which one does not", async () => {
    await run({ keys: images });
    const [old] = keys;
    const [next] = fresh;
    expect(await verifyBackup(vault, old.identity)).toEqual([
      expect.stringContaining("Database of 2027-01-10") as string,
      expect.stringContaining("oldest image") as string,
      expect.stringContaining("newest image") as string,
      "OK",
    ]);
    // New keys, a new database file and one new image, but the older images as they were.
    const recipients = fresh.map((pair) => pair.recipient);
    const tomorrow = new Date(NOW.getTime() + 86_400_000);
    await run({ keys: [...images, "4/w600.webp"] }, vault, TODAY, { recipients, now: tomorrow });
    const aged: Vault = {
      ...vault,
      list: async () =>
        (await vault.list()).map((file) => ({
          ...file,
          uploadedAt: file.name === "media/4/w600.webp.age" ? tomorrow : NOW,
        })),
    };
    await expect(verifyBackup(aged, next.identity)).rejects.toThrow(/oldest image/);
  });

  it("backup:verify says that there are no images, and does not fail", async () => {
    await run({ keys: [] });
    const lines = await verifyBackup(vault, keys[0].identity);
    expect(lines.at(-2)).toMatch(/^Images: none/);
    expect(lines.at(-1)).toBe("OK");
  });
});

describe("Backblaze B2, against a fake server", () => {
  let server: Server;
  let origin: string;
  let versions: { fileId: string; fileName: string; action: string; body: Buffer }[];
  let failures: number;

  beforeEach(async () => {
    versions = [];
    failures = 0;
    server = createServer((request, response) => {
      const parts: Buffer[] = [];
      request.on("data", (part: Buffer) => parts.push(part));
      request.on("end", () => {
        const url = new URL(request.url ?? "/", origin);
        const body = Buffer.concat(parts);
        const json = (value: object, status = 200) => {
          response.writeHead(status, { "Content-Type": "application/json" });
          response.end(JSON.stringify(value));
        };
        const operation = url.pathname.split("/").at(-1);
        if (operation === "b2_authorize_account") {
          json({
            authorizationToken: "t",
            apiInfo: { storageApi: { apiUrl: origin, downloadUrl: origin } },
          });
        } else if (operation === "b2_get_upload_url") {
          json({ uploadUrl: `${origin}/upload`, authorizationToken: "u" });
        } else if (operation === "upload") {
          if (failures > 0) {
            failures -= 1;
            json({ message: EMAIL }, 503);
            return;
          }
          const fileName = decodeURIComponent(String(request.headers["x-bz-file-name"]));
          versions.unshift({ fileId: String(versions.length), fileName, action: "upload", body });
          json({});
        } else if (operation === "b2_hide_file") {
          const { fileName } = JSON.parse(body.toString()) as { fileName: string };
          const fileId = String(versions.length);
          versions.unshift({ fileId, fileName, action: "hide", body: Buffer.alloc(0) });
          json({});
        } else if (operation === "b2_list_file_versions") {
          // One version a page, by name, the newest first.
          const sorted = [...versions].sort((a, b) =>
            a.fileName === b.fileName ? 0 : a.fileName < b.fileName ? -1 : 1,
          );
          const { startFileId } = JSON.parse(body.toString()) as { startFileId?: string };
          const at = Math.max(
            0,
            sorted.findIndex((version) => version.fileId === startFileId),
          );
          const [version, next] = sorted.slice(at);
          json({
            files:
              version === undefined
                ? []
                : [{ ...version, contentLength: version.body.length, uploadTimestamp: 1 }],
            nextFileName: next?.fileName ?? null,
            nextFileId: next?.fileId ?? null,
          });
        } else if (operation === "b2_download_file_by_id") {
          response.end(versions.find((v) => v.fileId === url.searchParams.get("fileId"))?.body);
        } else json({}, 404);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const b2 = () => createB2Vault({ keyId: "id", key: "k", bucketId: "b", authorizeOrigin: origin });

  it("uploads, repeats a failed upload, lists every page, hides and still opens a hidden file", async () => {
    failures = 1;
    const bucket = b2();
    await bucket.put("db/a b", Buffer.from("one"));
    await bucket.put("media/c", Buffer.from("three"));
    await bucket.hide("db/a b");
    const files = await bucket.list();
    expect(files.map(({ name, size, hidden }) => ({ name, size, hidden }))).toEqual([
      { name: "db/a b", size: 3, hidden: true },
      { name: "media/c", size: 5, hidden: false },
    ]);
    const [hidden] = files;
    if (hidden === undefined) throw new Error("no file");
    expect((await bucket.get(hidden)).toString()).toBe("one");
  });

  it("a refused upload fails with its status only", async () => {
    failures = 99;
    const error = await run({}, b2()).catch((caught: unknown) => caught);
    expect(error).not.toBeInstanceOf(BackupError);
    expect(failureCode(error)).toBe("B2_503");
  }, 20_000);
});
