// Task 8.2 (DEC120 a, c): where the encrypted files are kept. Backblaze B2 when hosted, a folder in
// the drill and the tests. Nothing here deletes: a file is only hidden, and the bucket's lifecycle
// rules delete what is hidden after about a day. So a key stolen from GitHub cannot erase a backup
// at once, but it can hide them all, and the rules would then delete them. The daily check in
// backup.ts reports a hidden or missing backup.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

export interface VaultFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly uploadedAt: Date;
  readonly hidden: boolean;
}

export interface Vault {
  /** The newest upload of every name, hidden ones included. */
  list(): Promise<VaultFile[]>;
  put(name: string, data: Buffer): Promise<void>;
  hide(name: string): Promise<void>;
  get(file: VaultFile): Promise<Buffer>;
}

const HIDDEN = ".hidden";

export function createFolderVault(root: string): Vault {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
    );
  return {
    list() {
      const files = existsSync(root) ? walk(root).filter((path) => !path.endsWith(HIDDEN)) : [];
      return Promise.resolve(
        files.map((path) => {
          const stat = statSync(path);
          return {
            id: path,
            name: relative(root, path).split(sep).join("/"),
            size: stat.size,
            uploadedAt: stat.mtime,
            hidden: existsSync(path + HIDDEN),
          };
        }),
      );
    },
    put(name, data) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
      return Promise.resolve();
    },
    hide(name) {
      writeFileSync(join(root, name) + HIDDEN, "");
      return Promise.resolve();
    },
    get: (file) => Promise.resolve(readFileSync(file.id)),
  };
}

export interface B2Settings {
  readonly keyId: string;
  readonly key: string;
  readonly bucketId: string;
  /** Tests only: a fake server. */
  readonly authorizeOrigin?: string;
}

/** Carries the operation and the HTTP status only, never an answer's text. */
export class VaultError extends Error {
  override name = "VaultError";
  readonly operation: string;
  readonly status: number;
  constructor(operation: string, status: number) {
    super(`B2 ${operation} answered ${String(status)}`);
    this.operation = operation;
    this.status = status;
  }
}

const B2_TIMEOUT_MS = 120_000;
const ATTEMPTS = 4;

interface B2Version {
  fileId: string;
  fileName: string;
  action: string;
  contentLength: number;
  uploadTimestamp: number;
}

interface B2Page {
  files: B2Version[];
  nextFileName: string | null;
  nextFileId: string | null;
}

/**
 * The B2 Native API, version 4. The daily key needs listFiles and writeFiles on one bucket; the
 * restore uses another key, with readFiles, that only the owner has.
 */
export function createB2Vault(settings: B2Settings): Vault {
  const origin = settings.authorizeOrigin ?? "https://api.backblazeb2.com";
  let session: Promise<{ apiUrl: string; downloadUrl: string; token: string }> | undefined;

  async function send(operation: string, url: string, init: RequestInit): Promise<Response> {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(B2_TIMEOUT_MS) });
    if (!response.ok) {
      await response.body?.cancel();
      throw new VaultError(operation, response.status);
    }
    return response;
  }

  /** B2 asks clients to repeat 408, 429 and 5xx, and a dropped connection. */
  async function retried<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (error) {
        const status = error instanceof VaultError ? error.status : 503;
        const again = status === 408 || status === 429 || status >= 500;
        if (!again || attempt === ATTEMPTS) throw error;
        await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
      }
    }
  }

  async function openSession() {
    const basic = Buffer.from(`${settings.keyId}:${settings.key}`).toString("base64");
    const response = await send("authorize", `${origin}/b2api/v4/b2_authorize_account`, {
      headers: { Authorization: `Basic ${basic}` },
    });
    const body = (await response.json()) as {
      authorizationToken: string;
      apiInfo: { storageApi: { apiUrl: string; downloadUrl: string } };
    };
    const { apiUrl, downloadUrl } = body.apiInfo.storageApi;
    return { apiUrl, downloadUrl, token: body.authorizationToken };
  }

  const authorize = () => (session ??= retried(openSession));

  async function call(operation: string, body: object): Promise<unknown> {
    const { apiUrl, token } = await authorize();
    const response = await send(operation, `${apiUrl}/b2api/v4/${operation}`, {
      method: "POST",
      headers: { Authorization: token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.json();
  }

  return {
    async list() {
      const newest = new Map<string, { file?: VaultFile; hidden: boolean }>();
      let from: { startFileName: string; startFileId: string | null } | undefined;
      do {
        const page = (await retried(() =>
          call("b2_list_file_versions", {
            bucketId: settings.bucketId,
            maxFileCount: 1000,
            ...from,
          }),
        )) as B2Page;
        // Versions of a name come newest first: a hide marker before its upload hides it.
        for (const version of page.files) {
          const seen = newest.get(version.fileName) ?? { hidden: version.action === "hide" };
          if (version.action === "upload" && seen.file === undefined) {
            seen.file = {
              id: version.fileId,
              name: version.fileName,
              size: version.contentLength,
              uploadedAt: new Date(version.uploadTimestamp),
              hidden: seen.hidden,
            };
          }
          newest.set(version.fileName, seen);
        }
        from =
          page.nextFileName === null
            ? undefined
            : { startFileName: page.nextFileName, startFileId: page.nextFileId };
      } while (from !== undefined);
      return [...newest.values()].flatMap(({ file }) => (file === undefined ? [] : [file]));
    },
    put: (name, data) =>
      retried(async () => {
        // A failed upload asks for a new address, as B2 requires.
        const target = (await call("b2_get_upload_url", { bucketId: settings.bucketId })) as {
          uploadUrl: string;
          authorizationToken: string;
        };
        const response = await send("upload", target.uploadUrl, {
          method: "POST",
          headers: {
            Authorization: target.authorizationToken,
            "X-Bz-File-Name": name.split("/").map(encodeURIComponent).join("/"),
            "Content-Type": "application/octet-stream",
            "X-Bz-Content-Sha1": createHash("sha1").update(data).digest("hex"),
          },
          body: new Uint8Array(data),
        });
        await response.body?.cancel();
      }),
    async hide(name) {
      await retried(() => call("b2_hide_file", { bucketId: settings.bucketId, fileName: name }));
    },
    get: (file) =>
      retried(async () => {
        const { downloadUrl, token } = await authorize();
        const response = await send(
          "download",
          `${downloadUrl}/b2api/v4/b2_download_file_by_id?fileId=${encodeURIComponent(file.id)}`,
          { headers: { Authorization: token } },
        );
        return Buffer.from(await response.arrayBuffer());
      }),
  };
}
