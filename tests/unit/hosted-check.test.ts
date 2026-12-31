// Task 8.3 (DEC121): the parts of pnpm hosted:check that need no hosted project.
import { describe, expect, it } from "vitest";
import {
  authDifferences,
  expectedAuthSettings,
  HOSTED_MINIMUMS,
  runChecks,
  signupNote,
  siteChecks,
} from "../../scripts/hosted-check.ts";

const SITE = "https://trial.example.test";

describe("DEC121 the settings of Supabase Auth", () => {
  const expected = expectedAuthSettings(SITE);
  const right = {
    ...Object.fromEntries([...expected, ...HOSTED_MINIMUMS]),
    smtp_host: "smtp.example.test",
  };

  it("knows the decision values and the Arabic templates", () => {
    expect(expected.get("jwt_exp")).toBe(600);
    expect(expected.get("password_min_length")).toBe(8);
    expect(expected.get("smtp_max_frequency")).toBe(60);
    expect(expected.get("mailer_secure_email_change_enabled")).toBe(true);
    const templates = [...expected.keys()].filter((name) => name.endsWith("_content"));
    expect(templates).toHaveLength(6);
    expect(expected.has("mailer_templates_password_changed_notification_content")).toBe(true);
  });

  it("finds nothing when they are right, whatever the line breaks of a pasted template", () => {
    const pasted = Object.fromEntries(
      Object.entries(right).map(([name, value]) => [
        name,
        typeof value === "string" ? value.replaceAll("\n", "\r\n").trim() : value,
      ]),
    );
    expect(authDifferences({ ...pasted, site_url: `${SITE}/` }, expected)).toEqual([]);
  });

  it("names what differs and never shows a value", () => {
    const wrong = {
      ...right,
      jwt_exp: 3600,
      security_captcha_enabled: false,
      mailer_templates_recovery_content: "<h2>Reset</h2>",
      // DEC74: the default of a new project.
      rate_limit_otp: 30,
      smtp_host: null,
      external_google_enabled: true,
    };
    expect(authDifferences(wrong, expected)).toEqual([
      "jwt_exp",
      "security_captcha_enabled",
      "mailer_templates_recovery_content",
      "rate_limit_otp",
      "smtp_host",
      "external_google_enabled",
    ]);
  });
});

it("DEC121 signup may be open or closed, and the check says which", () => {
  const expected = expectedAuthSettings(null);
  expect(expected.has("disable_signup")).toBe(false);
  expect(signupNote({ disable_signup: true })).toContain("التسجيل مغلق");
  expect(signupNote({ disable_signup: false })).toContain("التسجيل مفتوح");
});

describe("DEC121 the site", () => {
  const TOKEN = "probe";
  const supabaseUrl = "https://project.example.test";

  /** A site behind one proxy that appends the address, read with `hops` trusted proxies. */
  function site(hops: number, over: Record<string, string> = {}) {
    return siteChecks({ siteUrl: SITE, supabaseUrl, probeToken: TOKEN }, (address, sent = {}) => {
      const mine = "198.51.100.4";
      if (address.startsWith("https://www.cloudflare.com/")) {
        return Promise.resolve({ status: 200, headers: {}, body: `h=x\nip=${mine}\nts=1\n` });
      }
      const headers = {
        "strict-transport-security": "max-age=31536000; includeSubDomains",
        "content-security-policy": `script-src 'nonce-a'; connect-src ${supabaseUrl}`,
        "x-robots-tag": "noindex, nofollow",
        ...over,
      };
      if (!address.endsWith("/readyz")) return Promise.resolve({ status: 200, headers, body: "" });
      if (sent["x-probe-token"] !== TOKEN)
        return Promise.resolve({ status: 401, headers, body: "{}" });
      const chain = [sent["x-forwarded-for"], mine].filter((entry) => entry !== undefined);
      const client_address = chain[chain.length - hops] ?? null;
      const body = JSON.stringify({ status: "ready", checks: { database: true }, client_address });
      return Promise.resolve({ status: 200, headers, body });
    });
  }

  it("a right site passes every check", async () => {
    const lines: string[] = [];
    expect(await runChecks(site(1), (line) => lines.push(line))).toBe(0);
    expect(lines).toHaveLength(4);
  });

  it.each([0, 2])("SEC07 TRUSTED_PROXY_HOPS=%i is found wrong", async (hops) => {
    const lines: string[] = [];
    expect(await runChecks(site(hops), (line) => lines.push(line))).toBe(1);
    expect(lines.join()).toContain("TRUSTED_PROXY_HOPS");
    expect(lines.join()).not.toContain("198.51.100.4");
  });

  it("a page that search engines may show is found", async () => {
    expect(await runChecks(site(1, { "x-robots-tag": "" }), () => undefined)).toBe(1);
  });
});

it("a check that fails says its code only", async () => {
  const lines: string[] = [];
  const error = Object.assign(new Error("password of db.example.test"), { code: "28P01" });
  const wrong = await runChecks([{ name: "x", run: () => Promise.reject(error) }], (line) =>
    lines.push(line),
  );
  expect([wrong, lines]).toEqual([1, ["فشل   x: تعذّر الفحص (28P01)"]]);
});
