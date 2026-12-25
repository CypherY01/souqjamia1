// Task 7.4, owner review item 6 (FR40, FR41): the header's unread notifications, read again at an
// event or a join. A store of its own, not state or context of RealtimeProvider: the provider
// wraps the whole page, and an update of it while the page is still streaming made React draw the
// page again beside the streamed copy (CI on 5007163). Only NotificationCount reads this.
let count: number | null = null;
const listeners = new Set<() => void>();

/** Null: nothing read yet, the number rendered by the server stays. */
export function setUnreadCount(value: number | null): void {
  if (value === count) return;
  count = value;
  for (const listener of listeners) listener();
}

export function unreadCount(): number | null {
  return count;
}

export function subscribeUnreadCount(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
