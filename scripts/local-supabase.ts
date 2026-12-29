// Reads the local Supabase stack (task 1.4) through the CLI pinned in packages/db.
// Local development values only; nothing here touches a hosted project.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "smol-toml";
import { probeAuthCaptcha, type CaptchaCheck } from "../packages/domain/src/auth-captcha.ts";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DB_DIR = join(REPO_ROOT, "packages", "db");
export const CONFIG_TOML = join(DB_DIR, "supabase", "config.toml");

/**
 * Task 8.2: the folder of the stack that commands and integration tests use. SOUQ_STACK_DIR names a
 * second, temporary stack (scripts/second-stack.ts), so tests can run without touching the main one.
 */
export const STACK_DIR = process.env.SOUQ_STACK_DIR ?? DB_DIR;

export interface LocalStack {
  readonly apiUrl: string;
  readonly publishableKey: string;
  /**
   * The local stack's own secret key: integration tests use it for admin calls, and since task 4.1
   * pnpm env:local writes it for the web app and the worker (Storage, SEC08). Local only.
   */
  readonly secretKey: string;
  /**
   * Task 5.4 (DEC92): the local stack's JWT secret, which Realtime trusts. pnpm env:local writes it
   * for the web app, which signs the Realtime token of API120 with it. Local only.
   */
  readonly jwtSecret: string;
  readonly mailpitUrl: string;
  /** postgres role on the local database (task 2.1). Integration tests only. */
  readonly dbUrl: string;
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Throws unless the URL points at this machine. The integration tests change roles, grants and
 * functions, so they must never reach a hosted database (task 2.1).
 */
export function assertLocalUrl(url: string): string {
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`Refusing a non-local address (${host}). Integration tests run locally only.`);
  }
  return url;
}

/** The Supabase CLI script pinned in packages/db, run with this Node. */
export function supabaseCli(): string {
  const require = createRequire(join(DB_DIR, "package.json"));
  return join(dirname(require.resolve("supabase/package.json")), "dist", "supabase.js");
}

function asString(value: unknown, key: string): string {
  if (typeof value !== "string" || value === "") {
    throw new Error(
      `supabase status did not report ${key}. Is the local stack running (pnpm db:start)?`,
    );
  }
  return value;
}

/** Runs `supabase status -o json` and returns the values the app and the tests need. */
export function readLocalStack(dir: string = STACK_DIR): LocalStack {
  const result = spawnSync(process.execPath, [supabaseCli(), "status", "-o", "json"], {
    cwd: dir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error("The local Supabase stack is not running. Start it with `pnpm db:start`.");
  }
  const start = result.stdout.indexOf("{");
  const status: unknown = JSON.parse(result.stdout.slice(start));
  const record = (typeof status === "object" && status !== null ? status : {}) as Record<
    string,
    unknown
  >;
  return {
    apiUrl: asString(record.API_URL, "API_URL"),
    publishableKey: asString(record.PUBLISHABLE_KEY, "PUBLISHABLE_KEY"),
    secretKey: asString(record.SECRET_KEY, "SECRET_KEY"),
    jwtSecret: asString(record.JWT_SECRET, "JWT_SECRET"),
    mailpitUrl: asString(record.MAILPIT_URL ?? record.INBUCKET_URL, "MAILPIT_URL"),
    dbUrl: assertLocalUrl(asString(record.DB_URL, "DB_URL")),
  };
}

/**
 * Task 4.0 (DEC82): whether the local Supabase Auth verifies Turnstile tokens, asked as the web
 * app and the worker ask at start-up (probeAuthCaptcha in @souq/domain).
 */
export function localCaptchaCheck(
  stack: Pick<LocalStack, "apiUrl" | "publishableKey">,
): Promise<CaptchaCheck> {
  return probeAuthCaptcha({
    supabaseUrl: stack.apiUrl,
    publishableKey: stack.publishableKey,
    fetch,
  });
}

/** DEC63: email_confirmation_required, read from config.toml (the single local source). */
export function emailConfirmationRequired(configText = readFileSync(CONFIG_TOML, "utf8")): boolean {
  const config = parse(configText) as { auth?: { email?: { enable_confirmations?: unknown } } };
  const value = config.auth?.email?.enable_confirmations;
  if (typeof value !== "boolean")
    throw new Error("config.toml: auth.email.enable_confirmations is missing");
  return value;
}
