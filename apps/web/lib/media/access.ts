// Task 5.3 (plan/task-5.3.md): API041, the private link of one image (FR69, BR26, DEC21, DEC91,
// TC41). The database decides (app.chat_media_access), then Storage signs, after the transaction
// (DEC72), for 60 seconds at most.
//  - conversation_id: a chat image attached to a message of that same conversation, for one of
//    its two parties: the w1200 file. Anything else (a third party, another conversation's image,
//    a deleted image, an unknown or malformed id) is the same NOT_FOUND.
//  - verification_request_id (DEC55, task 7.6) and report_id (DEC43, task 7.2): NOT_FOUND until
//    those tasks (DEC91 c).
// The image id, its key and its link are never logged, notified, emailed or audited.
// Framework-free, so integration tests run it as is.
import { z } from "zod";
import { requireMember, type GuardContext } from "../auth/guards.ts";
import type { AppDb } from "../db/app-client.ts";
import { readJson } from "../http/body.ts";
import { ApiError } from "../http/errors.ts";
import { StorageUnavailableError, type MediaSigner } from "./storage.ts";

export interface MediaAccessContext extends GuardContext {
  db: AppDb;
  signer: MediaSigner;
}

/** contracts MediaAccessInput: exactly one of the three. */
export const MediaAccessBody = z.strictObject({
  conversation_id: z.uuid().optional(),
  verification_request_id: z.uuid().optional(),
  report_id: z.uuid().optional(),
});

/** contracts MediaAccess. */
export interface MediaAccess {
  url: string;
  expires_at: string;
}

const mediaId = z.uuid();

/** API041. */
export async function mediaAccess(
  request: Request,
  id: string,
  ctx: MediaAccessContext,
): Promise<MediaAccess> {
  const { identity } = await requireMember(ctx, { db: ctx.db });
  const input = await readJson(request, MediaAccessBody);
  const given = [input.conversation_id, input.verification_request_id, input.report_id].filter(
    (value) => value !== undefined,
  );
  if (given.length !== 1) {
    throw new ApiError("BAD_REQUEST", {
      fieldErrors: [{ field: "conversation_id", code: "one_of" }],
    });
  }
  const parsedId = mediaId.safeParse(id);
  // DEC91 c: the card and evidence images come with tasks 7.6 and 7.2.
  if (!parsedId.success || input.conversation_id === undefined) throw new ApiError("NOT_FOUND");
  const conversationId = input.conversation_id;

  const key = await ctx.db.withActor(identity.claims, ctx.traceId, async (tx) => {
    const result = await tx.query<{ object_key: string }>(
      "select object_key from app.chat_media_access($1::uuid, $2::uuid)",
      [parsedId.data, conversationId],
    );
    return result.rows[0]?.object_key;
  });
  if (key === undefined) throw new ApiError("NOT_FOUND");
  try {
    const link = await ctx.signer.signPrivate(key);
    return { url: link.url, expires_at: link.expiresAt.toISOString() };
  } catch (error) {
    if (error instanceof StorageUnavailableError) throw new ApiError("SERVICE_UNAVAILABLE");
    throw error;
  }
}
