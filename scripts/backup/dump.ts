// Task 8.2 (DEC120): pg_dump and psql from one pinned image, so the versions match on every
// machine, and the reading of a dump while it passes. The dump is data only: the tables come from
// the migrations. Plain text never touches a disk: `--log-driver none` keeps Docker from writing
// the container's output to its own log file.
import { spawn, type ChildProcess } from "node:child_process";
import { Transform } from "node:stream";
import { databaseConnection, isLocalDatabase } from "../../packages/domain/src/database-url.ts";

export { isLocalDatabase };

/** postgres:17.11-alpine3.24 (11 November 2026), multi-arch index digest. */
export const POSTGRES_IMAGE =
  "postgres@sha256:e5d2edd28b1f8d40a0a6c0c9cdc545b19b56a0d5d88f94bc11a97d970d4700d0";

/**
 * Left out on purpose: sessions and sign-in links (everyone signs in again after a restore), the
 * protection counters, Supabase's sign-in log, and Supabase Auth's own migration list.
 */
export const EXCLUDED_TABLES: readonly string[] = [
  "app.admin_session",
  "app.rate_limit_bucket",
  "auth.audit_log_entries",
  "auth.flow_state",
  "auth.mfa_amr_claims",
  "auth.mfa_challenges",
  "auth.oauth_client_states",
  "auth.one_time_tokens",
  "auth.refresh_tokens",
  "auth.saml_relay_states",
  "auth.schema_migrations",
  "auth.sessions",
  "auth.webauthn_challenges",
];

/** DEC121: verified TLS only, except to this machine. The CA is public: DATABASE_CA_CERT. */
export function clientConfig(databaseUrl: string) {
  return databaseConnection(databaseUrl, process.env.DATABASE_CA_CERT);
}

/** The CA goes into a file of the container, where libpq reads it, then the command starts. */
const WITH_CA = 'printf "%s" "$SOUQ_CA" > /tmp/ca.crt && exec "$@"';

/** What pg_dump and psql get: the values by the environment, and verify-full once hosted. */
export function imageCommand(databaseUrl: string, command: readonly string[]) {
  const { ssl } = clientConfig(databaseUrl);
  const url = new URL(databaseUrl);
  const env: Record<string, string> = {
    PGHOST: ssl === undefined ? "host.docker.internal" : url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1) || "postgres",
    ...(ssl === undefined
      ? { PGSSLMODE: "disable" }
      : { PGSSLMODE: "verify-full", PGSSLROOTCERT: "/tmp/ca.crt", SOUQ_CA: ssl.ca }),
  };
  return {
    env,
    command: ssl === undefined ? [...command] : ["sh", "-c", WITH_CA, "sh", ...command],
  };
}

function runInImage(databaseUrl: string, command: readonly string[]): ChildProcess {
  // The values go through the environment, never the command line, which other programs can read.
  const { env: pgEnv, command: started } = imageCommand(databaseUrl, command);
  return spawn(
    "docker",
    [
      "run",
      "--rm",
      "-i",
      "--log-driver",
      "none",
      "--add-host",
      "host.docker.internal:host-gateway",
      ...Object.keys(pgEnv).flatMap((name) => ["-e", name]),
      POSTGRES_IMAGE,
      ...started,
    ],
    { env: { ...process.env, ...pgEnv }, stdio: ["pipe", "pipe", "pipe"] },
  );
}

export function startDump(databaseUrl: string): ChildProcess {
  return runInImage(databaseUrl, [
    "pg_dump",
    "--data-only",
    "--no-owner",
    "--no-privileges",
    "--schema=public",
    "--schema=app",
    "--schema=auth",
    ...EXCLUDED_TABLES.map((table) => `--exclude-table-data=${table}`),
  ]);
}

export function startPsql(databaseUrl: string): ChildProcess {
  // sqlstate: an error names its code only, never the row it stopped on.
  return runInImage(databaseUrl, [
    "psql",
    "--no-psqlrc",
    "--quiet",
    "--set=ON_ERROR_STOP=1",
    "--set=VERBOSITY=sqlstate",
    "--output=/dev/null",
  ]);
}

const HEAD_BYTES = 400;

/** Passes a dump through unchanged, counts the rows of each table and sees whether it ended. */
export class DumpReader extends Transform {
  readonly rows = new Map<string, number>();
  complete = false;
  #head = Buffer.alloc(0);
  #table: string | null = null;

  #line(line: string): void {
    if (this.#table !== null) {
      if (line === "\\.") this.#table = null;
      else this.rows.set(this.#table, (this.rows.get(this.#table) ?? 0) + 1);
      return;
    }
    const table = /^COPY (\w+\.\w+) \(/.exec(line)?.[1];
    if (table !== undefined) {
      this.#table = table;
      this.rows.set(table, 0);
    } else if (line === "-- PostgreSQL database dump complete") {
      this.complete = true;
    }
  }

  override _transform(chunk: Buffer, _encoding: string, done: () => void): void {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      const part = chunk.subarray(start, Math.min(end, start + HEAD_BYTES));
      this.#line(Buffer.concat([this.#head, part]).toString("latin1"));
      this.#head = Buffer.alloc(0);
      start = end + 1;
    }
    if (this.#head.length < HEAD_BYTES) {
      this.#head = Buffer.concat([this.#head, chunk.subarray(start, start + HEAD_BYTES)]);
    }
    this.push(chunk);
    done();
  }
}

export function totalRows(rows: ReadonlyMap<string, number>): number {
  return [...rows.values()].reduce((sum, count) => sum + count, 0);
}

/** Runs `work` over the items, four at a time. */
export async function inParallel<T>(
  items: readonly T[],
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = items.values();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (const item of queue) await work(item);
    }),
  );
}
