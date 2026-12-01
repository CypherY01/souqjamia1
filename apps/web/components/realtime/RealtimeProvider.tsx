"use client";
// Task 5.4 (FR40, FR64, DEC92, contracts/realtime.md): Realtime for a member's pages.
//  - Joins the member's own channel user:{id}: notifications.changed fetches the header count
//    again (API115); inbox.changed and read.changed refresh the inbox page (/messages) only, so
//    no other page re-runs its reads (the market's searches count in RL04).
//  - Gives the conversation page subscribe() for conversation:{id} (MessageThread).
//  - A guest, a limited session or the /dev/ui gallery has no member: nothing connects.
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../../lib/client/api";
import {
  configureRealtime,
  subscribe,
  type RealtimeEvent,
  type RealtimeStatus,
} from "../../lib/client/realtime";
import { routes } from "../../lib/routes";

export interface RealtimeContextValue {
  /** Joins a private channel; returns the function that leaves it. */
  subscribe: (
    topic: string,
    onEvent: (event: RealtimeEvent) => void,
    onStatus: (status: RealtimeStatus) => void,
  ) => () => void;
  /** The header's unread notifications, null until an event changes it. */
  unreadNotifications: number | null;
}

function offline(
  _topic: string,
  _onEvent: (event: RealtimeEvent) => void,
  onStatus: (status: RealtimeStatus) => void,
): () => void {
  onStatus("off");
  return () => undefined;
}

const RealtimeContext = createContext<RealtimeContextValue>({
  subscribe: offline,
  unreadNotifications: null,
});

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}

/** A burst of events (a message, its read, its notification) refreshes the inbox once. */
const REFRESH_DELAY_MS = 800;

export interface RealtimeProviderProps {
  memberId: string | null;
  supabaseUrl: string;
  publishableKey: string;
  children: ReactNode;
}

export function RealtimeProvider({
  memberId,
  supabaseUrl,
  publishableKey,
  children,
}: RealtimeProviderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [unread, setUnread] = useState<number | null>(null);
  const onInbox = useRef(false);
  useEffect(() => {
    onInbox.current = pathname === routes.messages;
  }, [pathname]);

  useEffect(() => {
    if (memberId === null) return;
    configureRealtime({ supabaseUrl, publishableKey });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const leave = subscribe(
      `user:${memberId}`,
      (event) => {
        if (event.type === "notifications.changed") {
          void api
            .request<{ count: number }>(routes.api.unreadCount, { method: "GET" })
            .then((result) => {
              if (result.ok) setUnread(result.data.count);
            });
        } else if (
          (event.type === "inbox.changed" || event.type === "read.changed") &&
          onInbox.current
        ) {
          if (timer !== null) clearTimeout(timer);
          timer = setTimeout(() => {
            router.refresh();
          }, REFRESH_DELAY_MS);
        }
      },
      () => undefined,
    );
    return () => {
      if (timer !== null) clearTimeout(timer);
      leave();
    };
  }, [memberId, publishableKey, router, supabaseUrl]);

  return (
    <RealtimeContext.Provider
      value={{
        subscribe: memberId === null ? offline : subscribe,
        unreadNotifications: unread,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}
