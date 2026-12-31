// Task 8.3 (DEC68, DEC121): looks at the hosted project and says, line by line, what is right.
//   pnpm hosted:check --supabase   the database and Supabase, before the site is deployed
//   pnpm hosted:check              the same, then the site and the worker
// Whatever a program can look at is here, so the owner checks only what needs a person. It asks
// for its values at the terminal, shows none of them, and changes nothing: the database part runs
// in a transaction that is rolled back.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { request } from "node:https";
import { join } from "node:path";
import pg from "pg";
import { parse } from "smol-toml";
import { probeAuthCaptcha } from "../packages/domain/src/auth-captcha.ts";
import { securityViolations } from "../tests/integration/_harness/security.ts";
import { ask, useCaFile } from "./backup/ask.ts";
import { clientConfig } from "./backup/dump.ts";
import { CONFIG_TOML, DB_DIR } from "./local-supabase.ts";

export interface Check {
  readonly name: string;
  /** Null when it is right, otherwise what is wrong: never a value or a member's data. */
  readonly run: () => Promise<string | null>;
}

const MIGRATIONS = join(DB_DIR, "supabase", "migrations");

async function one<T extends pg.QueryResultRow>(client: pg.ClientBase, text: string): Promise<T> {
  const row = (await client.query<T>(text)).rows[0];
  if (row === undefined) throw new Error("no row");
  return row;
}

const count = async (client: pg.ClientBase, text: string): Promise<number> =>
  Number((await one<{ n: string }>(client, `select (${text})::text as n`)).n);

/** The database before any member: its tables, its rights and its reference data. */
export function databaseChecks(client: pg.ClientBase): Check[] {
  return [
    {
      name: "الهجرات كلها مطبَّقة",
      async run() {
        const files = readdirSync(MIGRATIONS)
          .filter((file) => file.endsWith(".sql"))
          .map((file) => file.slice(0, 14));
        const { rows } = await client.query<{ version: string }>(
          "select version from supabase_migrations.schema_migrations",
        );
        const applied = new Set(rows.map((row) => row.version));
        const missing = files.filter((version) => !applied.has(version)).length;
        const unknown = [...applied].filter((version) => !files.includes(version)).length;
        return missing + unknown === 0
          ? null
          : `ناقصة: ${String(missing)}، غير معروفة: ${String(unknown)}`;
      },
    },
    {
      name: "الفحص الأمني الشامل للجداول والدوال والأدوار (DEC68)",
      async run() {
        const found = await securityViolations(client);
        const shown = found.slice(0, 5).map((v) => `${v.rule} ${v.object} ${v.detail}`);
        return found.length === 0 ? null : `${String(found.length)}: ${shown.join(" | ")}`;
      },
    },
    {
      name: "أدوار الموقع والعامل والنسخ موجودة وبصلاحياتها",
      async run() {
        const n = await count(
          client,
          `select count(*) from pg_catalog.pg_roles
            where rolname in ('souq_web', 'souq_worker', 'souq_backup') and rolcanlogin
              and not rolsuper and not rolcreaterole and not rolcreatedb
              and rolbypassrls = (rolname = 'souq_backup')`,
        );
        return n === 3 ? null : "دور ناقص أو بصلاحية زائدة";
      },
    },
    {
      name: "الحذف النهائي للحسابات يملك صلاحيته على جداول الدخول (8.1)",
      async run() {
        const n = await count(
          client,
          `select count(*) from unnest(array['auth.users', 'auth.audit_log_entries', 'auth.flow_state']) t
            where pg_catalog.has_table_privilege('postgres', t, 'SELECT')
              and pg_catalog.has_table_privilege('postgres', t, 'DELETE')`,
        );
        return n === 3 ? null : "صلاحية ناقصة";
      },
    },
    {
      name: "التصنيفات السبعة والنسخة المعتمدة من الشروط والخصوصية",
      async run() {
        const categories = await count(
          client,
          "select count(*) from public.category where is_active",
        );
        const drafts = await count(
          client,
          "select count(*) from public.policy_version where version like 'draft%'",
        );
        const policies = await count(
          client,
          `select count(distinct policy_type) from public.policy_version where effective_at <= now()`,
        );
        return categories === 7 && drafts === 0 && policies === 2
          ? null
          : `تصنيفات: ${String(categories)}، سياسات: ${String(policies)}، مسودات: ${String(drafts)}`;
      },
    },
    {
      name: "لا بيانات تجريبية (كليات أو حسابات .test)",
      async run() {
        const colleges = await count(
          client,
          "select count(*) from public.college where source_ref = 'fixture'",
        );
        const users = await count(
          client,
          "select count(*) from auth.users where email like '%.test'",
        );
        return colleges + users === 0
          ? null
          : `كليات: ${String(colleges)}، حسابات: ${String(users)}`;
      },
    },
    {
      name: "مخازن الصور: العام واحد فقط",
      async run() {
        const { rows } = await client.query<{ id: string; public: boolean }>(
          "select id, public from storage.buckets order by id",
        );
        const found = rows.map((row) => `${row.id}:${String(row.public)}`).join(" ");
        return found === "media-private:false media-public:true quarantine:false"
          ? null
          : "مخزن ناقص أو زائد أو إعداده خطأ";
      },
    },
    {
      name: "سجل الدخول لا يُكتب في القاعدة",
      async run() {
        const sessions = await count(client, "select count(*) from auth.sessions");
        const fresh = await count(
          client,
          `select count(*) from auth.audit_log_entries
            where created_at > (select max(created_at) from auth.sessions) - interval '5 seconds'`,
        );
        if (sessions === 0) return "لا دخول بعد: سجّل دخولك إلى الموقع ثم أعد الفحص";
        return fresh === 0 ? null : "أوقفه من Authentication ثم Audit Logs";
      },
    },
  ];
}

/** What only a running site and worker can show. */
export function runningChecks(client: pg.ClientBase): Check[] {
  return [
    {
      name: "للموقع مالك واحد",
      async run() {
        const n = await count(
          client,
          "select count(*) from public.role_grant where role = 'owner' and revoked_at is null",
        );
        return n === 1 ? null : `العدد: ${String(n)}`;
      },
    },
    {
      name: "العامل ينفّذ مهامه",
      async run() {
        const recent = await count(
          client,
          `select count(*) from app.job where status = 'done' and completed_at > now() - interval '20 minutes'`,
        );
        const dead = await count(client, "select count(*) from app.job where status = 'dead'");
        if (dead > 0) return `مهام متوقفة: ${String(dead)}`;
        return recent > 0 ? null : "لم تكتمل مهمة خلال 20 دقيقة";
      },
    },
  ];
}

interface AuthConfig {
  auth: {
    jwt_expiry: number;
    minimum_password_length: number;
    enable_refresh_token_rotation: boolean;
    refresh_token_reuse_interval: number;
    enable_anonymous_sign_ins: boolean;
    enable_manual_linking: boolean;
    rate_limit: { email_sent: number };
    email: {
      double_confirm_changes: boolean;
      enable_confirmations: boolean;
      secure_password_change: boolean;
      max_frequency: string;
      otp_expiry: number;
      template: Record<string, { subject: string; content_path: string }>;
      notification: Record<string, { enabled: boolean; subject: string; content_path: string }>;
    };
  };
}

/**
 * DEC74: Supabase counts sign-ins, renewals and links by address, and sees every visitor at our
 * server's address, so its limits are ceilings for the whole site: at least these, per 5 minutes.
 * Each visitor's own limits are ours (lib/auth/limits.ts). Locally config.toml has the defaults.
 */
export const HOSTED_MINIMUMS: ReadonlyMap<string, number> = new Map([
  ["rate_limit_otp", 300],
  ["rate_limit_verify", 300],
  ["rate_limit_token_refresh", 1500],
]);

/** The values of config.toml under the names Supabase's Management API gives them. */
export function expectedAuthSettings(siteUrl: string | null): Map<string, unknown> {
  const { auth } = parse(readFileSync(CONFIG_TOML, "utf8")) as unknown as AuthConfig;
  const { email, rate_limit: limits } = auth;
  const html = (path: string): string => readFileSync(join(DB_DIR, path), "utf8");
  const expected = new Map<string, unknown>([
    ["jwt_exp", auth.jwt_expiry],
    ["password_min_length", auth.minimum_password_length],
    ["refresh_token_rotation_enabled", auth.enable_refresh_token_rotation],
    ["security_refresh_token_reuse_interval", auth.refresh_token_reuse_interval],
    ["external_anonymous_users_enabled", auth.enable_anonymous_sign_ins],
    ["security_manual_linking_enabled", auth.enable_manual_linking],
    ["external_email_enabled", true],
    ["mailer_autoconfirm", !email.enable_confirmations],
    ["mailer_secure_email_change_enabled", email.double_confirm_changes],
    ["mailer_otp_exp", email.otp_expiry],
    ["security_update_password_require_reauthentication", email.secure_password_change],
    ["smtp_max_frequency", Number.parseInt(email.max_frequency, 10)],
    ["rate_limit_email_sent", limits.email_sent],
    ["security_captcha_enabled", true],
    ["security_captcha_provider", "turnstile"],
  ]);
  for (const [name, template] of Object.entries(email.template)) {
    expected.set(`mailer_subjects_${name}`, template.subject);
    expected.set(`mailer_templates_${name}_content`, html(template.content_path));
  }
  for (const [name, notification] of Object.entries(email.notification)) {
    expected.set(`mailer_notifications_${name}_enabled`, notification.enabled);
    expected.set(`mailer_subjects_${name}_notification`, notification.subject);
    expected.set(`mailer_templates_${name}_notification_content`, html(notification.content_path));
  }
  if (siteUrl !== null) expected.set("site_url", siteUrl);
  return expected;
}

/** A pasted template can lose its last line break or gain Windows ones. */
const plain = (value: unknown): unknown =>
  typeof value === "string" ? value.replaceAll("\r\n", "\n").trim().replace(/\/$/, "") : value;

/** The names of the settings that differ, never their values. */
export function authDifferences(
  actual: Readonly<Record<string, unknown>>,
  expected: ReadonlyMap<string, unknown>,
): string[] {
  const names = [...expected]
    .filter(([name, value]) => plain(actual[name]) !== plain(value))
    .map(([name]) => name);
  for (const [name, least] of HOSTED_MINIMUMS) {
    if (!(Number(actual[name]) >= least)) names.push(name);
  }
  // Without a mail server of ours, Supabase writes to the project's own team only.
  if (typeof actual.smtp_host !== "string" || actual.smtp_host === "") names.push("smtp_host");
  for (const [name, value] of Object.entries(actual)) {
    const provider = /^external_(\w+)_enabled$/.exec(name)?.[1];
    if (value === true && provider !== undefined && provider !== "email" && !names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

/** DEC121: whether strangers can sign up now. */
export function signupNote(actual: Readonly<Record<string, unknown>>): string {
  return actual.disable_signup === true
    ? "معلومة: التسجيل مغلق. لا يستطيع أحد إنشاء حساب جديد."
    : "معلومة: التسجيل مفتوح لكل من عنده العنوان. أغلقه بعد أن يسجّل الجميع.";
}

export interface SupabaseTarget {
  readonly url: string;
  readonly publishableKey: string;
  readonly jwtSecret: string;
}

/** Joins one Realtime channel and gives the server's answer: "ok" or its reason. */
export function joinReason(
  target: Pick<SupabaseTarget, "url" | "publishableKey">,
  topic: string,
  isPrivate: boolean,
  token?: string,
): Promise<string> {
  const address = new URL("/realtime/v1/websocket", target.url);
  address.protocol = address.protocol === "https:" ? "wss:" : "ws:";
  address.searchParams.set("apikey", target.publishableKey);
  address.searchParams.set("vsn", "1.0.0");
  const socket = new WebSocket(address);
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("no answer"));
    }, 15_000);
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("no connection"));
    };
    socket.onopen = () => {
      const payload = {
        config: { broadcast: {}, presence: {}, postgres_changes: [], private: isPrivate },
        ...(token === undefined ? {} : { access_token: token }),
      };
      socket.send(
        JSON.stringify({ topic: `realtime:${topic}`, event: "phx_join", payload, ref: "1" }),
      );
    };
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as {
        event: string;
        payload: { status?: string; response?: { reason?: string } };
      };
      if (message.event !== "phx_reply") return;
      clearTimeout(timer);
      resolve(message.payload.status === "ok" ? "ok" : (message.payload.response?.reason ?? ""));
    };
  }).finally(() => {
    socket.close();
  });
}

/** A token like API120's for a member that does not exist: signed right, allowed nothing. */
function strangerToken(jwtSecret: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({
    sub: `realtime:${randomUUID()}`,
    session_id: randomUUID(),
    role: "souq_realtime",
    aud: "realtime",
    iat,
    exp: iat + 60,
  })}`;
  return `${body}.${createHmac("sha256", jwtSecret).update(body).digest("base64url")}`;
}

/** What anyone on the internet can try against Supabase itself. */
export function supabaseChecks(target: SupabaseTarget): Check[] {
  const auth = { apikey: target.publishableKey, "content-type": "application/json" };
  return [
    {
      name: "الدخول بلا تحقق Turnstile مرفوض (DEC52)",
      async run() {
        const answer = await probeAuthCaptcha({
          supabaseUrl: target.url,
          publishableKey: target.publishableKey,
          fetch,
        });
        return answer === "on" ? null : "التحقق غير مفعّل، أو Supabase لا يجيب";
      },
    },
    {
      // Cloudflare's test secret accepts any token, so this shows that the real one is in place.
      name: "رمز Turnstile مزوّر مرفوض (المفتاح حقيقي لا تجريبي)",
      async run() {
        const response = await fetch(`${target.url}/auth/v1/token?grant_type=password`, {
          method: "POST",
          headers: auth,
          body: JSON.stringify({
            email: "turnstile-probe@souqjamia1.test",
            password: randomUUID(),
            gotrue_meta_security: { captcha_token: randomBytes(24).toString("hex") },
          }),
          signal: AbortSignal.timeout(15_000),
        });
        const body = (await response.json().catch(() => null)) as { error_code?: string } | null;
        return body?.error_code === "captcha_failed" ? null : "قُبل الرمز المزوّر";
      },
    },
    {
      name: "القنوات العامة في Realtime مغلقة (DEC92)",
      async run() {
        const reason = await joinReason(target, `public-${randomUUID()}`, false);
        return reason.includes("PrivateOnly")
          ? null
          : "أوقف Allow public access من Realtime Settings";
      },
    },
    {
      name: "Realtime يقبل توقيعنا، ويمنع من ليس طرفاً في المحادثة (DEC92)",
      async run() {
        const token = strangerToken(target.jwtSecret);
        const reason = await joinReason(target, `conversation:${randomUUID()}`, true, token);
        if (reason === "ok") return "دخل غريب إلى قناة محادثة";
        return reason.startsWith("Unauthorized") ? null : "رُفض التوقيع: راجع JWT Secret";
      },
    },
  ];
}

/** Reads Supabase's own settings with a personal access token the owner deletes afterwards. */
export function settingsChecks(
  url: string,
  accessToken: string,
  siteUrl: string | null,
  note: (line: string) => void = console.log,
): Check[] {
  const ref = new URL(url).hostname.split(".")[0] ?? "";
  const read = async (path: string): Promise<Record<string, unknown>> => {
    const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/${path}`, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Supabase API ${String(response.status)}`);
    return (await response.json()) as Record<string, unknown>;
  };
  return [
    {
      name: "إعدادات الدخول والبريد وقوالبه العربية كما في المستودع",
      async run() {
        const actual = await read("config/auth");
        const wrong = authDifferences(actual, expectedAuthSettings(siteUrl));
        // DEC121: open while the known people sign up, then closed. Said, never a failure.
        note(signupNote(actual));
        return wrong.length === 0 ? null : `مختلفة: ${wrong.join("، ")}`;
      },
    },
    {
      name: "القاعدة ترفض الاتصال غير المشفّر (Enforce SSL)",
      async run() {
        const { currentConfig } = (await read("ssl-enforcement")) as {
          currentConfig?: { database?: boolean };
        };
        return currentConfig?.database === true ? null : "فعّل Enforce SSL من Database Settings";
      },
    },
  ];
}

interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

/** Over IPv4 always, so that both services of the address check see the same address. */
function get(address: string, headers: Record<string, string> = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const call = request(address, { family: 4, headers, timeout: 60_000 }, (response) => {
      const parts: Buffer[] = [];
      response.on("data", (part: Buffer) => parts.push(part));
      response.on("end", () => {
        const body = Buffer.concat(parts).toString("utf8");
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body });
      });
    });
    call.on("timeout", () => call.destroy(new Error("no answer")));
    call.on("error", reject);
    call.end();
  });
}

export interface SiteTarget {
  readonly siteUrl: string;
  readonly supabaseUrl: string;
  readonly probeToken: string;
}

export function siteChecks(target: SiteTarget, read: typeof get = get): Check[] {
  const site = new URL(target.siteUrl).origin;
  const probe = { "x-probe-token": target.probeToken };
  const address = async (headers: Record<string, string>): Promise<unknown> => {
    const body = JSON.parse((await read(`${site}/readyz`, headers)).body) as object;
    return "client_address" in body ? body.client_address : undefined;
  };
  return [
    {
      name: "الموقع يفتح",
      async run() {
        const answer = await read(`${site}/healthz`);
        return answer.status === 200 ? null : `الحالة ${String(answer.status)}`;
      },
    },
    {
      name: "ترويسات الأمان، ومحركات البحث ممنوعة",
      async run() {
        const { status, headers } = await read(`${site}/`);
        const csp = String(headers["content-security-policy"]);
        const wrong = [
          status === 200 ? "" : "status",
          String(headers["strict-transport-security"]).includes("max-age=31536000") ? "" : "HSTS",
          csp.includes("'nonce-") && csp.includes(new URL(target.supabaseUrl).host) ? "" : "CSP",
          String(headers["x-robots-tag"]).includes("noindex") ? "" : "noindex",
        ].filter((name) => name !== "");
        return wrong.length === 0 ? null : wrong.join("، ");
      },
    },
    {
      name: "فحص الجاهزية مغلق بلا رمز، والموقع يصل إلى القاعدة وإلى الدخول",
      async run() {
        const closed = await read(`${site}/readyz`);
        if (closed.status !== 401) return "مفتوح بلا رمز";
        const open = await read(`${site}/readyz`, probe);
        if (open.status === 401) return "PROBE_TOKEN مختلف عن الذي في اللوحة";
        const { checks } = JSON.parse(open.body) as { checks: Record<string, boolean> };
        const down = Object.keys(checks).filter((name) => !checks[name]);
        return down.length === 0 ? null : `لا يعمل: ${down.join("، ")}`;
      },
    },
    {
      name: "الموقع يعرف عنوان الزائر الحقيقي، ولا يصدّق عنواناً مزوّراً (SEC07)",
      async run() {
        const trace = await read("https://www.cloudflare.com/cdn-cgi/trace");
        const mine = /^ip=(.+)$/m.exec(trace.body)?.[1];
        const seen = await address(probe);
        const forged = await address({ ...probe, "x-forwarded-for": "203.0.113.7" });
        return mine !== undefined && seen === mine && forged === mine
          ? null
          : "غيّر TRUSTED_PROXY_HOPS إلى 1 ثم 2 ثم 3، وأعد الفحص بعد كل تغيير";
      },
    },
  ];
}

/** Runs the checks one by one. Returns how many are wrong. */
export async function runChecks(
  checks: readonly Check[],
  print: (line: string) => void,
): Promise<number> {
  let wrong = 0;
  for (const check of checks) {
    let problem: string | null;
    try {
      problem = await check.run();
    } catch (error) {
      // The code or the kind only: a message can carry an address.
      const code = (error as { code?: unknown } | null)?.code;
      problem = `تعذّر الفحص (${typeof code === "string" ? code : "UNEXPECTED"})`;
    }
    if (problem !== null) wrong += 1;
    print(problem === null ? `نجح   ${check.name}` : `فشل   ${check.name}: ${problem}`);
  }
  return wrong;
}

/** The space used, against the limits of the free plan: 500 MB and 1 GB. */
async function printSizes(client: pg.ClientBase): Promise<void> {
  const database = await count(client, "select pg_database_size(current_database())");
  const files = await count(
    client,
    "select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects",
  );
  const mb = (bytes: number): string => (bytes / 1_000_000).toFixed(0);
  console.log(`المساحة: القاعدة ${mb(database)} من 500 MB، والملفات ${mb(files)} من 1000 MB`);
}

if (import.meta.main) {
  const withSite = !process.argv.includes("--supabase");
  const values = await ask([
    "databaseUrl",
    "caFile",
    "supabaseUrl",
    "publishableKey",
    "jwtSecret",
    "accessToken",
  ]);
  const site = withSite ? await ask(["siteUrl", "probeToken"]) : null;
  useCaFile(values.caFile);
  const url = new URL(values.supabaseUrl).origin;
  const siteUrl = site === null ? null : new URL(site.siteUrl).origin;
  const client = new pg.Client(clientConfig(values.databaseUrl));
  let wrong = 0;
  try {
    await client.connect();
    console.log("نجح   اتصال مشفّر بالقاعدة، وشهادتها صحيحة");
    await client.query("begin");
    wrong += await runChecks(
      [
        ...databaseChecks(client),
        ...(site === null ? [] : runningChecks(client)),
        ...supabaseChecks({
          url,
          publishableKey: values.publishableKey,
          jwtSecret: values.jwtSecret,
        }),
        ...settingsChecks(url, values.accessToken, siteUrl),
        ...(site === null ? [] : siteChecks({ ...site, supabaseUrl: url })),
      ],
      console.log,
    );
    await client.query("rollback");
    await printSizes(client);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.error(`فشل   الاتصال بالقاعدة (${typeof code === "string" ? code : "UNEXPECTED"})`);
    wrong += 1;
  } finally {
    await client.end().catch(() => undefined);
  }
  console.log(wrong === 0 ? "كل شيء سليم." : `عدد ما يحتاج إصلاحاً: ${String(wrong)}`);
  console.log("احذف الآن رمز الوصول من صفحة Access Tokens في Supabase.");
  if (wrong > 0) process.exitCode = 1;
}
