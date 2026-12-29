// Task 7.1 (SEC02, DEC109 d): the one-time owner grant.
//   pnpm admin:bootstrap-owner <email>
// Gives the owner role to the existing, active account with this email, through
// app.bootstrap_owner() as postgres (the function has no grant to any server role). Refused once
// any owner grant exists, even a revoked one, so the route closes after its first use. No
// password is asked for or written anywhere.
// The database: the local stack (pnpm db:start) by default. For the hosted project (task 8.3):
//   pnpm admin:bootstrap-owner --hosted
// asks for the postgres address, its certificate and the email, and shows none of them.
import type pg from "pg";
import { ask, useCaFile } from "./backup/ask.ts";
import { clientConfig } from "./backup/dump.ts";

const MESSAGES: Readonly<Record<string, string>> = {
  STATE_CONFLICT: "للموقع مالك من قبل، فالتهيئة لا تعمل مرة ثانية (SEC02). لم يتغيّر شيء.",
  NOT_FOUND: "لا يوجد حساب بهذا البريد. سجّل الحساب أولاً من الموقع ثم أعد الأمر.",
  ACCOUNT_RESTRICTED: "هذا الحساب غير نشط (موقوف أو محظور أو بانتظار الحذف). لم يتغيّر شيء.",
};

/** The contract code app.raise_api_error() put in the message (SQLSTATE SJ001), or null. */
export function contractCodeOf(error: unknown): string | null {
  const record = error as { code?: unknown; message?: unknown } | null;
  if (record?.code !== "SJ001" || typeof record.message !== "string") return null;
  return /^([A-Z][A-Z_]*)/.exec(record.message)?.[1] ?? null;
}

export async function bootstrapOwner(
  client: Pick<pg.Client, "query">,
  email: string,
): Promise<string> {
  const result = await client.query<{ id: string }>("select app.bootstrap_owner($1)::text as id", [
    email,
  ]);
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error("app.bootstrap_owner returned no id");
  return id;
}

if (import.meta.main) {
  const hosted = process.argv[2] === "--hosted";
  const values = hosted ? await ask(["databaseUrl", "caFile", "email"]) : null;
  if (values !== null) useCaFile(values.caFile);
  const email = values?.email ?? process.argv[2]?.trim() ?? "";
  if (email === "" || !email.includes("@")) {
    console.error(
      "الاستعمال: pnpm admin:bootstrap-owner <البريد>، أو pnpm admin:bootstrap-owner --hosted",
    );
    process.exit(1);
  }
  let dbUrl = values?.databaseUrl;
  if (dbUrl === undefined) {
    const { readLocalStack } = await import("./local-supabase.ts");
    dbUrl = readLocalStack().dbUrl;
  }
  const { default: pgModule } = await import("pg");
  const client = new pgModule.Client(clientConfig(dbUrl));
  await client.connect();
  try {
    const id = await bootstrapOwner(client, email);
    console.log(`مُنح دور المالك للحساب ${id}. افتح /admin بعد الدخول بهذا البريد.`);
  } catch (error) {
    const code = contractCodeOf(error);
    console.error(code !== null && code in MESSAGES ? MESSAGES[code] : (error as Error).message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
