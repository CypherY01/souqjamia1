// FR48 (task 3.8): the in-app text and the destination of each notification event, derived on
// the server from the event and its context, never from the browser. The destination page
// checks access again with its own guard when it opens. The events and their email channel are
// in @souq/domain (NOTIFICATION_EVENTS); a later task adds its text and destination here.
import { enums, isContentType, isNotificationEventType, NOTIFICATION_EVENTS } from "@souq/domain";
import type { ContentType, NotificationEventType } from "@souq/domain";
import { formatDateTime, t, type MessageKey } from "@souq/i18n";
import { routes } from "../routes.ts";

const TEXT: Readonly<Record<NotificationEventType, MessageKey>> = {
  "account.deletion_requested": "notifications.events.account.deletion_requested",
  "account.deletion_recovered": "notifications.events.account.deletion_recovered",
  "wanted.expired": "notifications.events.wanted.expired",
  "message.new": "notifications.events.message.new",
  // Task 5.5 (DEC93 b): fixed text, no name and no amount; the destination is the conversation.
  "offer.received": "notifications.events.offer.received",
  "offer.accepted": "notifications.events.offer.accepted",
  "offer.rejected": "notifications.events.offer.rejected",
  "offer.cancelled": "notifications.events.offer.cancelled",
  "offer.withdrawn": "notifications.events.offer.withdrawn",
  "offer.expired": "notifications.events.offer.expired",
  // Task 6.1 (DEC106 e): fixed text, no name and no amount; the destination is the conversation.
  "deal.created": "notifications.events.deal.created",
  "deal.completed": "notifications.events.deal.completed",
  "deal.cancelled": "notifications.events.deal.cancelled",
  "deal.expired": "notifications.events.deal.expired",
  // Task 6.2 (DEC108 f): fixed text, no name or stars; the destination is the deal.
  "review.received": "notifications.events.review.received",
  // Task 7.1 (DEC109 g): fixed text, no reason. A grant opens the admin panel.
  "role.granted": "notifications.events.role.granted",
  "role.revoked": "notifications.events.role.revoked",
  // Task 7.3 (DEC112 z and h): the texts with a value are built by detailText below.
  "report.closed": "notifications.events.report.closed.unknown",
  "moderation.warned": "notifications.events.moderation.unknown",
  "moderation.content_hidden": "notifications.events.moderation.unknown",
  "moderation.suspended": "notifications.events.moderation.unknown",
  "moderation.banned": "notifications.events.moderation.unknown",
  // Task 7.4 (DEC114 t): fixed texts, no reviewer and no reason.
  "moderation.unsuspended": "notifications.events.moderation.unsuspended",
  "moderation.unbanned": "notifications.events.moderation.unbanned",
  "moderation.suspension_ended": "notifications.events.moderation.suspension_ended",
  // Task 7.5 (DEC115 m): the kind or the reason is added by detailText below.
  "moderation.content_unhidden": "notifications.events.moderation.unknown",
  "moderation.name_reset": "notifications.events.moderation.unknown",
  "moderation.avatar_removed": "notifications.events.moderation.unknown",
};

/**
 * Task 7.3: what a notice of task 7.3 shows besides its event, read in the same row
 * (app.my_notifications): the outcome of a closed report (DEC112 z), and the reason the reviewer
 * chose, the end of a suspension and the kind of content hidden (DEC112 h).
 */
export interface NotificationDetail {
  reportOutcome: string | null;
  noticeReason: string | null;
  noticeTarget: string | null;
  restrictionEndsAt: Date | null;
  /** Task 7.5: the tab of the listing or the request now, and the deal of the review. */
  noticeTab: string | null;
  noticeDealId: string | null;
  /** CONTACT_EMAIL, for a manual objection (section 3 of the addendum). */
  contactEmail: string;
}

const REASONS = new Set(enums.ReportReason as readonly string[]);

function isKind(target: string | null): target is ContentType {
  return target !== null && isContentType(target);
}

/** Task 7.5: a content notice opens the content where its owner sees it, a name or a picture
 * notice the profile's edit page; null for the others. */
function moderationDestination(
  eventType: NotificationEventType,
  detail: NotificationDetail | null,
): string | null {
  if (eventType === "moderation.name_reset" || eventType === "moderation.avatar_removed") {
    return routes.account.profile;
  }
  if (
    detail === null ||
    (eventType !== "moderation.content_hidden" && eventType !== "moderation.content_unhidden")
  ) {
    return null;
  }
  const tab = detail.noticeTab === null ? "" : `?status=${encodeURIComponent(detail.noticeTab)}`;
  if (detail.noticeTarget === "listing") return `${routes.account.listings}${tab}`;
  if (detail.noticeTarget === "wanted") return `${routes.account.wanted}${tab}`;
  return detail.noticeDealId === null ? null : routes.account.deal(detail.noticeDealId);
}

/** DEC112 h: the fixed text with the reason's name and the contact address, or null. */
function detailText(eventType: NotificationEventType, detail: NotificationDetail): string | null {
  if (eventType === "report.closed") {
    return detail.reportOutcome === "action_taken" || detail.reportOutcome === "no_violation"
      ? t(`notifications.events.report.closed.${detail.reportOutcome}`)
      : null;
  }
  if (!eventType.startsWith("moderation.")) return null;
  // Task 7.4: the end of a restriction has a fixed text and no reason (DEC114 e and t).
  if (
    eventType === "moderation.unsuspended" ||
    eventType === "moderation.unbanned" ||
    eventType === "moderation.suspension_ended"
  ) {
    return null;
  }
  // Task 7.5: a lifted hiding has its kind and no reason.
  if (eventType === "moderation.content_unhidden" && isKind(detail.noticeTarget)) {
    return t(`notifications.events.moderation.content_unhidden.${detail.noticeTarget}`);
  }
  // An address read left to right inside the Arabic sentence (FSI ... PDI).
  const contact = `\u2068${detail.contactEmail}\u2069`;
  if (detail.noticeReason === null || !REASONS.has(detail.noticeReason)) {
    return t("notifications.events.moderation.unknown", { contact });
  }
  const reason = t(`reports.reason.${detail.noticeReason as enums.ReportReason}.label`);
  switch (eventType) {
    case "moderation.warned":
      return t("notifications.events.moderation.warned", { reason, contact });
    case "moderation.content_hidden":
      return isKind(detail.noticeTarget)
        ? t(`notifications.events.moderation.content_hidden.${detail.noticeTarget}`, {
            reason,
            contact,
          })
        : t("notifications.events.moderation.unknown", { contact });
    case "moderation.suspended":
      return detail.restrictionEndsAt === null
        ? t("notifications.events.moderation.unknown", { contact })
        : t("notifications.events.moderation.suspended", {
            reason,
            contact,
            date: formatDateTime(detail.restrictionEndsAt),
          });
    case "moderation.name_reset":
      return t("notifications.events.moderation.name_reset", { reason, contact });
    case "moderation.avatar_removed":
      return t("notifications.events.moderation.avatar_removed", { reason, contact });
    case "moderation.banned":
      return t("notifications.events.moderation.banned", { reason, contact });
    default:
      return null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A fixed local path for a context this build can open, or null. */
function destinationOf(
  contextType: enums.NotificationContextType,
  contextId: string | null,
): string | null {
  switch (contextType) {
    // Task 5.2 (DEC90): the conversation itself; its page checks the participant again.
    case "conversation":
      return contextId !== null && UUID.test(contextId) ? routes.conversation(contextId) : null;
    // Task 7.3 (DEC112 z): «بلاغاتي», where the closed report shows its outcome.
    case "report":
      return routes.account.reports;
    // Task 6.2 (DEC108 f): the deal page; it checks the party again.
    case "deal":
      return contextId !== null && UUID.test(contextId) ? routes.account.deal(contextId) : null;
    case "account":
      return routes.account.home;
    // Task 4.6 (DEC87): the closed tab of «طلباتي», where the reopening deadline is shown.
    case "wanted":
      return `${routes.account.wanted}?status=closed`;
    default:
      return null;
  }
}

export interface NotificationView {
  text: string;
  /** null: «غير متاح» (plan/screens.md), for an event or context this build does not know. */
  destination: string | null;
}

export function notificationView(
  eventType: string,
  contextType: enums.NotificationContextType,
  contextId: string | null = null,
  detail: NotificationDetail | null = null,
): NotificationView {
  if (!isNotificationEventType(eventType)) {
    return { text: t("notifications.events.unknown"), destination: null };
  }
  const known = NOTIFICATION_EVENTS[eventType].context === contextType;
  const detailed = known && detail !== null ? detailText(eventType, detail) : null;
  return {
    text: detailed ?? t(known ? TEXT[eventType] : "notifications.events.unknown"),
    destination: !known
      ? null
      : eventType === "role.granted"
        ? routes.admin.home
        : (moderationDestination(eventType, detail) ?? destinationOf(contextType, contextId)),
  };
}
