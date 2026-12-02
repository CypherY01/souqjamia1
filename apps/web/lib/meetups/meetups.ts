// Task 5.6 (plan/task-5.6.md, DEC94): meetups. API059 (FR37, FR38, FR42, BR10, BR14, BR34,
// DEC28, DEC44, RL08, TC16, TC46) and API060 (FR39, FR65, BR34, DEC39, TC47).
//  - The guard is member (x-access participant: a member, then the database's participant check;
//    a third party, an unknown or a malformed id are the same 404).
//  - Both take an Idempotency-Key (contract, DEC94 i). The proposer, the recipient and the
//    reasons come from the database, never the body.
//  - The place is exactly one of a meeting point or a short text (DEC44, DEC94 a); the time is
//    checked by the database's clock (30 minutes to 30 days, BR14).
//  - The place text and the note are member text: never logged, notified, emailed or audited.
// Framework-free, so integration tests run it as is.
import { parseMeetupNote, parsePlaceText, type MeetupAction } from "@souq/domain";
import type { enums } from "@souq/domain";
import { z } from "zod";
import { requireMember } from "../auth/guards.ts";
import type { MeetingPointRef } from "../catalog.ts";
import type { ConversationsContext } from "../conversations/conversations.ts";
import type { Tx } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { ApiError } from "../http/errors.ts";
import { idempotencyKey } from "../http/idempotency.ts";

/** API059's body (contracts MeetupInput). */
export const MeetupSendBody = z.strictObject({
  location_id: z.uuid().optional(),
  place_text: z.string().max(2000).optional(),
  scheduled_at: z.iso.datetime({ offset: true }),
  timezone: z.literal("Asia/Riyadh"),
  note: z.string().max(5000).optional(),
  replaces_id: z.uuid().optional(),
});

/** API060's body (contracts MeetupAction). */
export const MeetupActionBody = z.strictObject({
  action: z.enum(["accept", "reject", "cancel"]),
  expected_version: z.number().int().min(1).max(2_147_483_647),
});

/** contracts Meetup. */
export interface Meetup {
  id: string;
  conversation_id: string;
  message_id: string;
  proposer_id: string;
  recipient_id: string;
  location: MeetingPointRef | null;
  place_text: string | null;
  scheduled_at: string;
  timezone: "Asia/Riyadh";
  note: string | null;
  status: enums.MeetupStatus;
  replaces_id: string | null;
  cancelled_at: string | null;
  cancel_reason: enums.MeetupCancelReason | null;
  late_cancel: boolean;
  version: number;
}

export interface ProposedMeetup {
  meetup: Meetup;
  /** false for a retry with the same Idempotency-Key: the route answers 200 instead of 201. */
  created: boolean;
}

interface MeetupRow {
  meetup_id: string;
  conversation_id: string;
  message_id: string;
  proposer_id: string;
  recipient_id: string;
  location_id: string | null;
  location_key: string | null;
  location_kind: enums.MeetingPointKind | null;
  location_label_ar: string | null;
  location_label_en: string | null;
  place_text: string | null;
  scheduled_at: Date;
  timezone: "Asia/Riyadh";
  note: string | null;
  status: enums.MeetupStatus;
  replaces_id: string | null;
  cancelled_at: Date | null;
  cancel_reason: enums.MeetupCancelReason | null;
  late_cancel: boolean;
  version: number;
}

const MEETUP_COLUMNS = `meetup_id, conversation_id, message_id, proposer_id, recipient_id,
  location_id, location_key, location_kind, location_label_ar, location_label_en, place_text,
  scheduled_at, timezone, note, status, replaces_id, cancelled_at, cancel_reason, late_cancel,
  version`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function meetupOf(row: MeetupRow): Meetup {
  return {
    id: row.meetup_id,
    conversation_id: row.conversation_id,
    message_id: row.message_id,
    proposer_id: row.proposer_id,
    recipient_id: row.recipient_id,
    location:
      row.location_id === null || row.location_key === null || row.location_kind === null
        ? null
        : {
            id: row.location_id,
            key: row.location_key,
            kind: row.location_kind,
            label_ar: row.location_label_ar ?? "",
            label_en: row.location_label_en,
          },
    place_text: row.place_text,
    scheduled_at: row.scheduled_at.toISOString(),
    timezone: row.timezone,
    note: row.note,
    status: row.status,
    replaces_id: row.replaces_id,
    cancelled_at: row.cancelled_at === null ? null : row.cancelled_at.toISOString(),
    cancel_reason: row.cancel_reason,
    late_cancel: row.late_cancel,
    version: row.version,
  };
}

/** The meetup cards of the given messages of a conversation, in the reader's transaction. */
export async function readMeetupsIn(
  tx: Tx,
  conversationId: string,
  messageIds: readonly string[],
): Promise<Map<string, Meetup>> {
  if (messageIds.length === 0) return new Map();
  const result = await tx.query<MeetupRow>(
    `select ${MEETUP_COLUMNS} from app.conversation_meetups($1::uuid, $2::uuid[])`,
    [conversationId, [...messageIds]],
  );
  return new Map(result.rows.map((row) => [row.message_id, meetupOf(row)]));
}

async function readMeetup(tx: Tx, id: string): Promise<Meetup | null> {
  const result = await tx.query<MeetupRow>(
    `select ${MEETUP_COLUMNS} from app.meetup_detail($1::uuid)`,
    [id],
  );
  const row = result.rows[0];
  return row === undefined ? null : meetupOf(row);
}

/** The input as the database takes it: one place, the note normalized (DEC44, DEC94 a). */
export function meetupInput(body: z.infer<typeof MeetupSendBody>): Record<string, string> {
  const hasPoint = body.location_id !== undefined;
  const hasText = body.place_text !== undefined;
  if (hasPoint === hasText) {
    throw new ApiError("VALIDATION_FAILED", {
      fieldErrors: [{ field: "location_id", code: "one_of" }],
    });
  }
  const input: Record<string, string> = {
    scheduled_at: body.scheduled_at,
    timezone: body.timezone,
  };
  if (body.location_id !== undefined) input.location_id = body.location_id;
  if (body.place_text !== undefined) {
    const place = parsePlaceText(body.place_text);
    if (!place.ok) {
      throw new ApiError("VALIDATION_FAILED", {
        fieldErrors: [{ field: "place_text", code: place.error }],
      });
    }
    input.place_text = place.value ?? "";
  }
  const note = parseMeetupNote(body.note);
  if (!note.ok) {
    throw new ApiError("VALIDATION_FAILED", { fieldErrors: [{ field: "note", code: note.error }] });
  }
  if (note.value !== null) input.note = note.value;
  if (body.replaces_id !== undefined) input.replaces_id = body.replaces_id;
  return input;
}

/** API059: a party's meetup proposal card, or the saved one (same Idempotency-Key). */
export async function proposeMeetup(
  request: Request,
  ctx: ConversationsContext,
  conversationId: string,
): Promise<ProposedMeetup> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(conversationId)) throw new ApiError("NOT_FOUND");
  const key = idempotencyKey(request);
  const input = meetupInput(await readJson(request, MeetupSendBody));

  // DEC72: the whole body may run again, with the same input and key.
  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ meetup_id: string; created: boolean }>(
      "select meetup_id, created from app.propose_meetup($1::uuid, $2::uuid, $3::jsonb)",
      [conversationId, key, JSON.stringify(input)],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("app.propose_meetup returned no row");
    const meetup = await readMeetup(tx, row.meetup_id);
    if (meetup === null) throw new Error("the proposed meetup is not readable");
    return { meetup, created: row.created };
  });
}

/** API060: accept or reject (the recipient), cancel (either party), once (BR34). */
export async function decideMeetup(
  request: Request,
  ctx: ConversationsContext,
  meetupId: string,
): Promise<Meetup> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  if (!UUID.test(meetupId)) throw new ApiError("NOT_FOUND");
  const key = idempotencyKey(request);
  const input = await readJson(request, MeetupActionBody);
  const action: MeetupAction = input.action;

  return ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    await tx.query("select app.decide_meetup($1::uuid, $2, $3::integer, $4::uuid)", [
      meetupId,
      action,
      input.expected_version,
      key,
    ]);
    const meetup = await readMeetup(tx, meetupId);
    if (meetup === null) throw new Error("the decided meetup is not readable");
    return meetup;
  });
}
