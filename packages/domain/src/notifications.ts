// Task 3.8 (FR48, BR38, SEC11, DEC49, DEC65): the notification events and their email channel.
// The same rows are in app.notification_event (20261122170000_notifications.sql), where the
// database decides whether an email job is queued and whether it may be sent now.
// tests/integration/notification-events.test.ts keeps the two lists equal.
//
// Adding an event (tasks 5.x, 6.x, 7.x): a row in the task's migration and an entry here, its
// in-app text in packages/i18n/src/ar/notifications.json and its destination in
// apps/web/lib/notifications/events.ts. A 'required' event also needs its email in
// packages/email/src/notifications.ts; an optional one uses its group's email.
import type { NotificationContextType } from "./enums.ts";

/** The four optional email groups of public.notification_preference, all off by default (DEC96). */
export const EMAIL_GROUPS = ["offers", "deals", "reports", "reviews"] as const;
export type EmailGroup = (typeof EMAIL_GROUPS)[number];

/**
 * required  security or essential administrative email: never disabled (BR38, SEC11)
 * a group   optional, sent only while the member has the group on
 * none      in-app only (a new message, SEC11)
 */
export type EmailChannel = "required" | EmailGroup | "none";

export const EMAIL_CHANNELS: readonly EmailChannel[] = ["required", ...EMAIL_GROUPS, "none"];

export interface NotificationEventDefinition {
  readonly context: NotificationContextType;
  readonly email: EmailChannel;
}

export const NOTIFICATION_EVENTS = {
  // Task 3.7 (FR72, SEC11, owner condition 1 on task 3.8).
  "account.deletion_requested": { context: "account", email: "required" },
  "account.deletion_recovered": { context: "account", email: "required" },
  // Task 4.6 (DEC87): a wanted request reached its end; in-app only.
  "wanted.expired": { context: "wanted", email: "none" },
  // Task 5.2 (SEC11, DEC90): a new message, in-app only, one per conversation until read.
  "message.new": { context: "conversation", email: "none" },
  // Task 5.5 (DEC93 b): offers, with the conversation as destination; fixed text, no amount.
  "offer.received": { context: "conversation", email: "offers" },
  "offer.accepted": { context: "conversation", email: "offers" },
  "offer.rejected": { context: "conversation", email: "offers" },
  "offer.cancelled": { context: "conversation", email: "offers" },
  "offer.withdrawn": { context: "conversation", email: "none" },
  "offer.expired": { context: "conversation", email: "none" },
  // Task 6.1 (DEC106 e): deals, with the conversation as destination; fixed text, no name or
  // amount. The deals email group (off by default) for created and completed only.
  "deal.created": { context: "conversation", email: "deals" },
  "deal.completed": { context: "conversation", email: "deals" },
  "deal.cancelled": { context: "conversation", email: "none" },
  "deal.expired": { context: "conversation", email: "none" },
  // Task 6.2 (DEC108 f): a review arrived; fixed text, no name or stars; the deal as destination,
  // the reviews email group (off by default, DEC49).
  "review.received": { context: "deal", email: "reviews" },
  // Task 7.1 (DEC109 g): a role granted or revoked; in-app only, fixed text, no reason.
  "role.granted": { context: "account", email: "none" },
  "role.revoked": { context: "account", email: "none" },
  // Task 7.3 (DEC112 z and h): the reporter at closure (the reports group); the member's notices,
  // whose context is the moderation action, with a required email for a suspension or a ban.
  "report.closed": { context: "report", email: "reports" },
  "moderation.warned": { context: "account", email: "none" },
  "moderation.content_hidden": { context: "account", email: "none" },
  "moderation.suspended": { context: "account", email: "required" },
  "moderation.banned": { context: "account", email: "required" },
  // Task 7.4 (DEC114 t): a restriction lifted by hand (a required email: the member may have
  // stopped signing in), and a suspension that ended by itself (in-app; its email named the end).
  "moderation.unsuspended": { context: "account", email: "required" },
  "moderation.unbanned": { context: "account", email: "required" },
  "moderation.suspension_ended": { context: "account", email: "none" },
  // Task 7.5 (DEC115 m): in-app only, fixed texts, with no reviewer and no hint of a report.
  "moderation.content_unhidden": { context: "account", email: "none" },
  "moderation.name_reset": { context: "account", email: "none" },
  "moderation.avatar_removed": { context: "account", email: "none" },
} as const satisfies Record<string, NotificationEventDefinition>;

export type NotificationEventType = keyof typeof NOTIFICATION_EVENTS;

export function isNotificationEventType(value: string): value is NotificationEventType {
  return Object.hasOwn(NOTIFICATION_EVENTS, value);
}

export function isEmailGroup(value: string): value is EmailGroup {
  return (EMAIL_GROUPS as readonly string[]).includes(value);
}

export function isEmailChannel(value: string): value is EmailChannel {
  return (EMAIL_CHANNELS as readonly string[]).includes(value);
}
