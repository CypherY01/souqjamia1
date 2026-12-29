// Task 8.3 (DEC121, SEC02): the web app, the worker and the backup reach a hosted database over
// verified TLS only. A database that offers no TLS, shows a certificate of another CA, or one of
// another host is refused, and the names of the user and the database are never sent in clear.
import dns from "node:dns";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPool as webPool } from "../../apps/web/lib/db/app-client.ts";
import { createPool as workerPool } from "../../apps/worker/src/db.ts";
import {
  databaseConnection,
  databaseTlsReady,
  parseCaCert,
} from "../../packages/domain/src/index.ts";
import { clientConfig, imageCommand } from "../../scripts/backup/dump.ts";
import {
  fakePostgres,
  newCa,
  serverCertificate,
  type FakePostgres,
  type TestCa,
} from "../support/tls.ts";

const HOST = "db.example.test";
let ca: TestCa;
let otherCa: TestCa;
let server: FakePostgres | undefined;

beforeAll(() => {
  ca = newCa("Test CA");
  otherCa = newCa("Another CA");
});

beforeEach(() => {
  // The host names of these tests are on this machine, whatever its network says.
  vi.spyOn(dns, "lookup").mockImplementation(((
    _host: string,
    options: { all?: boolean },
    done: (error: null, address: unknown, family?: number) => void,
  ) => {
    if (options.all === true) done(null, [{ address: "127.0.0.1", family: 4 }]);
    else done(null, "127.0.0.1", 4);
  }) as never);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await server?.close();
  server = undefined;
});

const address = (query = ""): string =>
  `postgresql://souq_web@${HOST}:${String(server?.port)}/postgres${query}`;

/** Opens one connection as each program does, and closes it. */
const programs = {
  "the web app": async (url: string, cert: string) => {
    const pool = webPool(url, cert);
    try {
      (await pool.connect()).release();
    } finally {
      await pool.end();
    }
  },
  "the worker": async (url: string, cert: string) => {
    const pool = workerPool(url, cert);
    try {
      (await pool.connect()).release();
    } finally {
      await pool.end();
    }
  },
  "the backup": async (url: string, cert: string) => {
    vi.stubEnv("DATABASE_CA_CERT", cert);
    const client = new pg.Client(clientConfig(url));
    client.on("error", () => undefined);
    await client.connect();
    await client.end();
  },
};

describe.each(Object.entries(programs))("DEC121 %s and a hosted database", (_name, connect) => {
  it("connects when the certificate and the host are right", async () => {
    server = await fakePostgres(serverCertificate(ca, HOST));
    await connect(address(), ca.cert);
    expect(server.entered()).toBe(1);
  });

  it("refuses a certificate of another CA", async () => {
    server = await fakePostgres(serverCertificate(otherCa, HOST));
    await expect(connect(address(), ca.cert)).rejects.toThrow(/certificate|signature/i);
    expect([server.entered(), server.clear()]).toEqual([0, 0]);
  });

  it("refuses a certificate of another host", async () => {
    server = await fakePostgres(serverCertificate(ca, "other.example.test"));
    await expect(connect(address(), ca.cert)).rejects.toThrow(/altnames|Hostname/i);
    expect([server.entered(), server.clear()]).toEqual([0, 0]);
  });

  it("refuses a database without TLS, and sends nothing in clear", async () => {
    server = await fakePostgres(null);
    await expect(connect(address(), ca.cert)).rejects.toThrow(/SSL/);
    expect(server.clear()).toBe(0);
  });

  it("an option in the address cannot turn the check off", async () => {
    server = await fakePostgres(serverCertificate(otherCa, HOST));
    for (const mode of ["disable", "prefer", "no-verify"]) {
      await expect(connect(address(`?sslmode=${mode}`), ca.cert)).rejects.toThrow();
    }
    expect([server.entered(), server.clear()]).toEqual([0, 0]);
  });

  it("refuses to start without the certificate", async () => {
    server = await fakePostgres(null);
    await expect(connect(address(), "")).rejects.toThrow("DATABASE_CA_CERT");
    expect(server.clear()).toBe(0);
  });
});

describe("DEC121 the settings", () => {
  it("this machine needs no certificate, any other host does", () => {
    const local = "postgresql://souq_web@127.0.0.1:54322/postgres";
    expect(databaseConnection(local, undefined)).toEqual({ connectionString: local });
    expect(databaseTlsReady(local, undefined)).toBe(true);
    for (const host of ["127.0.0.2", "localhost.example.test", "10.0.0.5", HOST]) {
      expect(databaseTlsReady(`postgresql://a@${host}/postgres`, undefined), host).toBe(false);
    }
    expect(() => databaseConnection(`${local}?host=${HOST}`, ca.cert)).toThrow("host option");
  });

  it("the certificate is accepted with real or written line breaks, and nothing else is", () => {
    expect(parseCaCert(ca.cert.replaceAll("\n", "\\n"))).toBe(ca.cert);
    expect(parseCaCert(ca.cert.replaceAll("\n", "\r\n"))).not.toBeNull();
    for (const value of [undefined, "", "certificate", "-----BEGIN CERTIFICATE-----"]) {
      expect(parseCaCert(value)).toBeNull();
    }
  });

  it("pg_dump and psql check the certificate and the host, with no value on the command line", () => {
    vi.stubEnv("DATABASE_CA_CERT", ca.cert);
    const hosted = imageCommand(`postgresql://souq_backup:pw@${HOST}:5432/postgres`, ["pg_dump"]);
    expect(hosted.env).toMatchObject({
      PGHOST: HOST,
      PGSSLMODE: "verify-full",
      PGSSLROOTCERT: "/tmp/ca.crt",
      SOUQ_CA: ca.cert,
    });
    expect(hosted.command.slice(3)).toEqual(["sh", "pg_dump"]);
    expect(hosted.command.join(" ")).not.toMatch(/pw|example|CERTIFICATE/);
    vi.stubEnv("DATABASE_CA_CERT", "");
    expect(() => imageCommand(`postgresql://a@${HOST}/postgres`, ["pg_dump"])).toThrow();
  });

  it("no program opens a connection around the check", () => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    // These only ever talk to the local database, and assertLocalUrl refuses any other.
    const localOnly = ["drill.ts", "write-local-env.ts", "review-listings.ts"];
    const open: string[] = [];
    for (const folder of ["apps/web/lib", "apps/worker/src", "scripts"]) {
      for (const file of readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })) {
        if (!file.endsWith(".ts") || file.includes("node_modules")) continue;
        const text = readFileSync(join(root, folder, file), "utf8");
        const opens = /new \w+\.(?:Pool|Client)\(/.test(text);
        if (!opens || localOnly.some((name) => file.endsWith(name))) continue;
        if (!/databaseConnection\(|clientConfig\(/.test(text)) open.push(file);
      }
    }
    expect(open).toEqual([]);
  });
});
