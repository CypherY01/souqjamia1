// DEC105 (plan/task-wa.md): the seller's optional WhatsApp number. API121 readMyWhatsApp(),
// API122 setWhatsApp() and API123 whatsAppLink() over app.my_whatsapp, app.set_whatsapp and
// app.whatsapp_link; whatsAppStateIn() for the conversation page (app.whatsapp_state).
// The number is checked for its country here (libphonenumber-js, parseWhatsAppNumber) and its
// format again by the database. It never goes to logs, the audit, email or notifications
// (DEC105 i). Framework-free, so integration tests run it as is.
import { nationalNumberOf, parseWhatsAppNumber, whatsAppTitle, whatsAppUrl } from "@souq/domain";
import { t } from "@souq/i18n";
import { z } from "zod";
import { requireMember, type GuardContext } from "../auth/guards.ts";
import type { AppDb, Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { ApiError } from "../http/errors.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** contracts WhatsAppSettings: the member's own number. */
export interface WhatsAppSettings {
  country: string;
  /** The national part, digits only, for the edit form. */
  national_number: string;
  enabled: boolean;
  version: number;
  updated_at: string;
}

/** contracts WhatsAppOk. */
export interface WhatsAppData {
  whatsapp: WhatsAppSettings | null;
}

/** DEC105 b and c: what a party sees in a conversation. */
export type WhatsAppState = "available" | "after_reply" | "shown" | "none";

export interface WhatsAppContext extends GuardContext {
  db: AppDb;
}

/** API122's body (contracts WhatsAppInput): number null deletes it. */
export const WhatsAppBody = z.strictObject({
  country: z.string().max(2).optional(),
  number: z.string().max(40).nullable(),
  enabled: z.boolean().optional(),
  expected_version: z.int().min(0),
});

interface SettingsRow {
  country: string;
  e164: string;
  enabled: boolean;
  version: number;
  updated_at: Date;
}

function settingsOf(row: SettingsRow | undefined): WhatsAppSettings | null {
  if (row === undefined) return null;
  return {
    country: row.country,
    national_number: nationalNumberOf(row.e164),
    enabled: row.enabled,
    version: row.version,
    updated_at: row.updated_at.toISOString(),
  };
}

/** The member's own number, read in their transaction (the account page). */
export async function whatsAppSettingsIn(tx: Tx): Promise<WhatsAppSettings | null> {
  const result = await tx.query<SettingsRow>(
    "select country, e164, enabled, version, updated_at from app.my_whatsapp()",
  );
  return settingsOf(result.rows[0]);
}

/** API121. */
export async function readMyWhatsApp(ctx: WhatsAppContext): Promise<WhatsAppData> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const whatsapp = await ctx.db.withActor(identity.claims, ctx.traceId, (tx) =>
    whatsAppSettingsIn(tx),
  );
  return { whatsapp };
}

/** API122: adds, changes, switches or deletes the number; returns it (null when deleted). */
export async function setWhatsApp(request: Request, ctx: WhatsAppContext): Promise<WhatsAppData> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const input = await readJson(request, WhatsAppBody);
  let country: string | null = null;
  let e164: string | null = null;
  if (input.number !== null) {
    const parsed = parseWhatsAppNumber(input.country ?? "", input.number);
    if (!parsed.ok) {
      const field = parsed.error === "country" ? "country" : "number";
      throw new ApiError("VALIDATION_FAILED", { fieldErrors: [{ field, code: parsed.error }] });
    }
    if (input.enabled === undefined) {
      throw new ApiError("VALIDATION_FAILED", {
        fieldErrors: [{ field: "enabled", code: "required" }],
      });
    }
    country = parsed.country;
    e164 = parsed.e164;
  }
  // DEC72: the whole body may run again; it does everything through tx, with the same inputs.
  const whatsapp = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<SettingsRow>(
      `select country, e164, enabled, version, updated_at
         from app.set_whatsapp($1, $2, $3, $4)`,
      [country, e164, input.enabled ?? false, input.expected_version],
    );
    return settingsOf(result.rows[0]);
  });
  return { whatsapp };
}

/** The session member's state in one of their conversations (the page's transaction). */
export async function whatsAppStateIn(tx: Tx, conversationId: string): Promise<WhatsAppState> {
  const result = await tx.query<{ state: WhatsAppState }>(
    "select state from app.whatsapp_state($1)",
    [conversationId],
  );
  return result.rows[0]?.state ?? "none";
}

/** DEC105 g: the first message, with the context's title cut safely. */
export function whatsAppMessage(title: string): string {
  return t("whatsapp.firstMessage", { title: whatsAppTitle(title) });
}

/** API123: the wa.me link for the buyer, or NOT_FOUND with no reason (DEC105 c, e). */
export async function whatsAppLink(
  ctx: WhatsAppContext,
  conversationId: string,
): Promise<{ url: string }> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(conversationId)) throw new ApiError("NOT_FOUND");
  const row = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ e164: string; title: string }>(
      "select e164, title from app.whatsapp_link($1)",
      [conversationId],
    );
    return result.rows[0];
  });
  if (row === undefined) throw new ApiError("NOT_FOUND");
  return { url: whatsAppUrl(row.e164, whatsAppMessage(row.title)) };
}
