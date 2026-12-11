// Task 4.7: the read of /profile/{id} for the server page, with the page's session (the reader of
// is_favorite). Each outcome is a state of the page: the generic 404, a stale or forged cursor
// (back to the tab's start), or a failure with a retry; never the generic error page.
import { headers } from "next/headers";
import { log } from "@souq/log";
import { pageSession } from "../auth/page.ts";
import { appDb } from "../db/app-client.ts";
import { serverEnv } from "../env.ts";
import { ApiError } from "../http/errors.ts";
import { DEFAULT_LIMIT } from "../http/cursor.ts";
import { traceIdOf } from "../http/trace.ts";
import {
  inboxRequest,
  readConversation,
  readMyConversations,
} from "../conversations/conversations.ts";
import {
  readProfileContactItems,
  readProfilePage,
  type ContactItem,
  type ProfilePageData,
  type ProfileTab,
} from "./public.ts";

export type ProfilePageResult =
  | { kind: "ok"; data: ProfilePageData; viewerId: string | null }
  | { kind: "notFound" }
  | { kind: "invalid" }
  | { kind: "failed" };

const TABS: readonly ProfileTab[] = ["listings", "sold", "wanted", "reviews"];

/** The tab of the page's ?tab=, the listings tab when absent or unknown. */
export function profileTabOf(value: string | undefined): ProfileTab {
  return TABS.find((tab) => tab === value) ?? "listings";
}

export async function loadProfilePage(
  id: string,
  tab: ProfileTab,
  cursor: string | null,
): Promise<ProfilePageResult> {
  const requestHeaders = await headers();
  const traceId = traceIdOf(requestHeaders);
  const env = serverEnv();
  const auth = await pageSession();
  try {
    const data = await readProfilePage(
      {
        db: appDb(),
        traceId,
        appSecret: env.APP_SECRET,
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        claims: auth?.identity.claims ?? null,
      },
      id,
      tab,
      cursor,
      DEFAULT_LIMIT,
    );
    if (data === null) return { kind: "notFound" };
    return { kind: "ok", data, viewerId: auth?.identity.userId ?? null };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")
    ) {
      return { kind: "invalid" };
    }
    log.error("profile.page_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "failed" };
  }
}

/**
 * DEC104 (task m2): what «راسل البائع» does on /profile/{id}, read for the page's reader:
 *  - none: the reader's own profile, a block between them, or nothing open to talk about;
 *  - guest: a link to sign in that comes back to the profile (the profile has an open item);
 *  - conversation: the reader's latest conversation with this member opens;
 *  - items: one opens at once, several open «عن أي إعلان أو طلب؟».
 * A failed read hides the button (the page stays).
 */
export type ProfileContact =
  | { kind: "none" }
  | { kind: "guest" }
  | { kind: "conversation"; id: string }
  | { kind: "items"; items: ContactItem[] };

export async function loadProfileContact(profileId: string): Promise<ProfileContact> {
  const traceId = traceIdOf(await headers());
  const env = serverEnv();
  const auth = await pageSession();
  if (auth?.identity.userId === profileId) return { kind: "none" };
  try {
    const items = await readProfileContactItems(
      {
        db: appDb(),
        traceId,
        appSecret: env.APP_SECRET,
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        claims: auth?.identity.claims ?? null,
      },
      profileId,
    );
    if (items === null) return { kind: "none" };
    if (auth === null) return items.length > 0 ? { kind: "guest" } : { kind: "none" };

    const ctx = {
      db: appDb(),
      traceId,
      appSecret: env.APP_SECRET,
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      identity: () => Promise.resolve(auth.identity),
    };
    // A member who cannot write yet (email, terms) reads no inbox: the items, and API051 says why.
    const latest = await readMyConversations(
      ctx,
      inboxRequest(new URLSearchParams({ other_id: profileId, limit: "1" })),
    ).catch(() => null);
    const first = latest?.items[0];
    if (first !== undefined) {
      const detail = await readConversation(ctx, first.id);
      return detail.capabilities.disabled_reasons.message === "blocked"
        ? { kind: "none" }
        : { kind: "conversation", id: first.id };
    }
    return items.length > 0 ? { kind: "items", items } : { kind: "none" };
  } catch (error) {
    log.error("profile.contact_read_failed", {
      trace_id: traceId,
      error: error instanceof ApiError ? error.code : "unexpected",
    });
    return { kind: "none" };
  }
}
