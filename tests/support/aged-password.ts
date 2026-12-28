// Task 7.8 (DEC118): a signed-in browser whose last password entry is ten minutes old, so /admin
// asks for the password on its first opening. The entry's time is moved back in the local
// database, then the session is renewed at Supabase Auth: the new token carries the old time in
// `amr`. Local stack only; the tokens stay in memory.
import type { BrowserContext } from "@playwright/test";
import pg from "pg";
import { assertLocalUrl, readLocalStack } from "../../scripts/local-supabase.ts";

const COOKIE = /^sb-.+-auth-token(\.\d+)?$/;
/** The chunk size of @supabase/ssr. */
const CHUNK = 3180;

export async function agePassword(context: BrowserContext, userId: string): Promise<void> {
  const stack = readLocalStack();
  const client = new pg.Client({ connectionString: assertLocalUrl(stack.dbUrl) });
  await client.connect();
  try {
    await client.query(
      `update auth.mfa_amr_claims set created_at = now() - interval '10 minutes',
              updated_at = now() - interval '10 minutes'
        where session_id in (select id from auth.sessions where user_id = $1)`,
      [userId],
    );
    await client.query("delete from app.admin_session where user_id = $1", [userId]);
  } finally {
    await client.end();
  }
  const cookies = (await context.cookies())
    .filter((cookie) => COOKIE.test(cookie.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const first = cookies[0];
  if (first === undefined) throw new Error("no session cookie");
  const value = cookies.map((cookie) => cookie.value).join("");
  const session = JSON.parse(
    Buffer.from(value.replace(/^base64-/, ""), "base64url").toString(),
  ) as { refresh_token: string };
  const response = await fetch(`${stack.apiUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: stack.publishableKey, "content-type": "application/json" },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (!response.ok) throw new Error(`renewal answered ${String(response.status)}`);
  const renewed = `base64-${Buffer.from(await response.text()).toString("base64url")}`;
  const name = first.name.replace(/\.\d+$/, "");
  const parts = renewed.match(new RegExp(`.{1,${String(CHUNK)}}`, "g")) ?? [];
  await context.clearCookies({ name: COOKIE });
  await context.addCookies(
    parts.map((part, index) => ({
      ...first,
      name: parts.length === 1 ? name : `${name}.${String(index)}`,
      value: part,
    })),
  );
}
