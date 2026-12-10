// Task 5.4 (FR40, FR41, FR49, DEC92, contracts/realtime.md): the browser's Realtime connection.
//  - One connection per tab, every channel private. Events are content-free; the page fetches
//    the data again through REST (API054, API052, API115), which checks access again.
//  - The token (API120) lives in this module's memory only: never localStorage, sessionStorage,
//    a cookie or a log. It is renewed when less than 30 seconds are left (DEC92).
//  - A refused token (logged out, restricted, deletion pending) stops Realtime for the page:
//    «تحديث» keeps working, and there is no polling (DEC92).
//  - closeRealtime() runs with every session change (logout, login, signup, deletion), FR49.
import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from "@supabase/realtime-js";
import { createRealtimeClient } from "../supabase/browser.ts";
import { api } from "./api.ts";
import { routes } from "../routes.ts";

/** DEC92: renew the two-minute token when less than this is left. */
export const RENEW_MARGIN_MS = 30_000;

export type RealtimeStatus = "connecting" | "live" | "off";

/** The common fields of every event (contracts/realtime.md). */
export interface RealtimeEvent {
  type: string;
  v: number;
  conversation_id?: string;
  message_seq?: number;
  last_seq?: number;
  last_read_seq?: number;
}

export type TokenResult =
  { kind: "ok"; token: string; expiresAt: number } | { kind: "refused" } | { kind: "failed" };

export interface TokenSource {
  get(): Promise<string | null>;
  /** A refusal (401/403): no more tokens until clear(). */
  readonly stopped: boolean;
  clear(): void;
}

/** The token cache: one request at a time, renewed RENEW_MARGIN_MS before it expires. */
export function createTokenSource(
  request: () => Promise<TokenResult>,
  now: () => number = Date.now,
): TokenSource {
  let cached: { token: string; expiresAt: number } | null = null;
  let inflight: Promise<string | null> | null = null;
  let stopped = false;
  let generation = 0;
  return {
    get stopped() {
      return stopped;
    },
    async get() {
      if (stopped) return null;
      if (cached !== null && cached.expiresAt - now() > RENEW_MARGIN_MS) return cached.token;
      if (inflight === null) {
        const mine = generation;
        inflight = request().then((result) => {
          if (mine !== generation) return null;
          inflight = null;
          if (result.kind === "ok") {
            cached = { token: result.token, expiresAt: result.expiresAt };
            return result.token;
          }
          cached = null;
          if (result.kind === "refused") stopped = true;
          return null;
        });
      }
      return inflight;
    },
    clear() {
      generation += 1;
      cached = null;
      inflight = null;
      stopped = false;
    },
  };
}

const REFUSALS = new Set([
  "UNAUTHENTICATED",
  "RECOVERY_SESSION_ONLY",
  "DELETION_PENDING",
  "ACCOUNT_RESTRICTED",
  "EMAIL_NOT_CONFIRMED",
  "TERMS_NOT_ACKNOWLEDGED",
  "FORBIDDEN",
]);

async function requestToken(): Promise<TokenResult> {
  const result = await api.request<{ token: string; expires_at: string }>(
    routes.api.realtimeToken,
    { method: "POST" },
  );
  if (result.ok) {
    return {
      kind: "ok",
      token: result.data.token,
      expiresAt: Date.parse(result.data.expires_at),
    };
  }
  return REFUSALS.has(result.code) ? { kind: "refused" } : { kind: "failed" };
}

export interface RealtimeConfig {
  supabaseUrl: string;
  publishableKey: string;
}

let config: RealtimeConfig | null = null;
let client: ReturnType<typeof createRealtimeClient> | null = null;
const tokens = createTokenSource(requestToken);

/** Set once by RealtimeProvider with the public Supabase URL and key. */
export function configureRealtime(value: RealtimeConfig): void {
  config = value;
}

function clientOf(): ReturnType<typeof createRealtimeClient> | null {
  if (config === null) return null;
  client ??= createRealtimeClient(config.supabaseUrl, config.publishableKey, () => tokens.get());
  return client;
}

/**
 * Joins the private channel `topic` and calls onEvent for each event, onStatus when the channel
 * is live or not. A join (first or after a reconnection) is reported as "live", so the caller
 * fetches the gap (FR41). Returns the function that leaves the channel.
 */
export function subscribe(
  topic: string,
  onEvent: (event: RealtimeEvent) => void,
  onStatus: (status: RealtimeStatus) => void,
): () => void {
  const realtime = clientOf();
  if (realtime === null) {
    onStatus("off");
    return () => undefined;
  }
  let channel: RealtimeChannel | null = null;
  const state = { left: false };
  const isLeft = (): boolean => state.left;
  onStatus("connecting");
  void (async () => {
    // The token first: a join sent before it would carry the publishable key (task 5.4 item 0).
    const token = await tokens.get();
    if (isLeft()) return;
    if (token === null) {
      onStatus("off");
      return;
    }
    await realtime.setAuth();
    if (isLeft()) return;
    channel = realtime.channel(topic, { config: { private: true } });
    channel.on("broadcast", { event: "*" }, (message: { payload?: unknown }) => {
      const payload = message.payload;
      if (typeof payload === "object" && payload !== null && "type" in payload) {
        onEvent(payload as RealtimeEvent);
      }
    });
    channel.subscribe((status, error) => {
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) onStatus("live");
      else onStatus("off");
      // A refused join (no access to this channel any more) is not retried: realtime-js would
      // ask again every few seconds, and each try runs the policy in the database.
      const refused = error?.message.includes("Unauthorized") === true || tokens.stopped;
      if (status !== REALTIME_SUBSCRIBE_STATES.SUBSCRIBED && refused && channel !== null) {
        void realtime.removeChannel(channel);
      }
    });
  })();
  return () => {
    state.left = true;
    if (channel !== null) void realtime.removeChannel(channel);
  };
}

/** The longest a session change waits for the connection's close to complete (FR49). */
export const CLOSE_WAIT_MS = 2_000;

/**
 * FR49, TC56: closes every channel and the connection and forgets the token. Resolves once the
 * close is complete (the server acknowledged it), or after CLOSE_WAIT_MS at most. A caller that
 * leaves the page awaits it first: a page load started while the close is still in progress
 * tears the socket down without a completed close (the TC56 flake, plan/phase-1.md).
 */
export async function closeRealtime(): Promise<void> {
  const current = client;
  client = null;
  tokens.clear();
  if (current === null) return;
  // disconnect(), not removeAllChannels(): that one waits for each leave to be acknowledged.
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    current.disconnect().catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, CLOSE_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}
