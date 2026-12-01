// Task 5.4 (DEC36, DEC92): the browser's Supabase connection, for Realtime only. It is
// @supabase/realtime-js alone, not the whole supabase-js: session cookies are HttpOnly (task 3.1),
// so the browser has no Supabase Auth session, no PostgREST and no Storage calls to make. Its
// token is API120's Realtime-only token, given through `accessToken`, which realtime-js calls on
// connect and on every heartbeat (25 seconds) to renew it.
import { RealtimeClient } from "@supabase/realtime-js";

export function createRealtimeClient(
  supabaseUrl: string,
  publishableKey: string,
  accessToken: () => Promise<string | null>,
): RealtimeClient {
  const endpoint = new URL("/realtime/v1", supabaseUrl).toString();
  return new RealtimeClient(endpoint, { params: { apikey: publishableKey }, accessToken });
}
