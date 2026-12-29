"use client";
// Task 5.2 (FR31, FR41, FR64, BR31, DEC13, DEC14, DEC90, plan/screens.md): a conversation's messages
// and its writing box.
//  - The server renders the messages (the latest 50, or the page before ?before=), so they show
//    without JavaScript, with «رسائل جديدة» before the first incoming message after the reader's
//    cursor and a plain «رسائل أقدم» link. Ordered by message_seq, never by id (BR31).
//  - The box is a form (method="post") that JavaScript sends: SubmitButton waits for React (task
//    4.0). Each message gets its client_message_id before the first attempt and keeps it for every
//    retry (FR41, DEC14): «جارٍ الإرسال», then «محفوظة», or «فشلت» with «أعد المحاولة» and the
//    same id and text, so a retry never saves it twice (TC13). Pending and failed messages live in
//    this component's memory only, never in browser storage (DEC90).
//  - Enter sends and Shift+Enter is a new line on a desktop pointer; on touch screens Enter is a
//    new line and the button sends (plan/screens.md).
//  - Task 5.4 (FR40, FR41, DEC92): the private channel conversation:{id} says a message came
//    (number only); the thread fetches what came after the last number (API054 after_seq), as
//    «تحديث» and every send do. Each join (first or after a reconnection) fetches the gap too.
//    «تحديث» stays, with a line that says whether Realtime is on; there is no polling.
//  - The read cursor (API056) moves to the last shown message while the page is visible, once per
//    higher number; GET never moves it, so without JavaScript nothing is marked read (SEC05).
//  - The other party hidden (DEC89 party_unavailable): the box is disabled with the reason.
//  - Task 5.3 (FR69, DEC21, DEC91): up to three images with the text or without it
//    (ChatImagePicker); «أرسل» waits until every image is ready. A message's images are the
//    server's 60-second private links (MessageImages); a pending one says how many images it has.
//  - Task 5.5 (FR33 to FR35, DEC93): an offer message shows its card (OfferCard); the buyer has
//    «أرسل عرض سعر» (OfferDialog), disabled with the reason when an offer cannot be sent. On
//    offer.changed the thread reads the latest page again to update the cards, and the page's
//    server part is refreshed (capabilities, context card, today's reference); context.changed
//    refreshes it too. «تحديث» does both as well.
//  - DEC96: meetups left Phase 1 (task 5.6 removed); the page shows one safety line instead.
//  - Item ي (task m1): every fetch that brings new messages refreshes the server part too, so the
//    inbox beside the thread shows the latest message.
//  - Task 5.7 (BR30, DEC92, DEC95 b): a block in either direction (reason blocked) shows the same
//    neutral line to both parties instead of the box, disables offers and acceptances, and
//    leaves the channel (the server refuses the join too); the history stays readable.
//  - DEC103 (task m2): the messages scroll inside their own area (the page's intro lines at its
//    top); smaller bubbles as wide as their text, two colors; no «أنت» or name above each one
//    (screen readers still get the author); the time small and muted with ✓ for a saved message
//    of the reader («محفوظة» for screen readers); the box is one line that grows, with the image
//    button and a send icon. No «تحديث» button and no Realtime line while it works (item ق5): a
//    small line appears only when the channel dropped after joining, with «حدّث» beside it, and
//    goes away when it is back. data-realtime keeps the channel's state for the tests.
//  - Task 6.1 (FR66, DEC106): a deal message shows its card (DealCard); the seller has
//    «سجّل البيعة» (DealDialog) only when the conversation can take a deal. deal.changed reads the
//    cards and the server part again, as offer.changed. The owner's addition 1: a sold listing or
//    found request without a deal in this conversation shows one line instead of both buttons.
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SubmitEvent,
} from "react";
import { MESSAGE_BODY_MAX, MESSAGES_PAGE_MAX, parseMessageInput } from "@souq/domain";
import { formatNumber, formatShortDateTime, formatWait, t } from "@souq/i18n";
import { Ban, Check, Clock, Send, TriangleAlert, WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { api, type ApiFailure } from "../../lib/client/api";
import type { RealtimeStatus } from "../../lib/client/realtime";
import type { Message } from "../../lib/conversations/messages";
import type { Deal } from "../../lib/deals/deals";
import type { Offer } from "../../lib/offers/offers";
import { routes } from "../../lib/routes";
import { useRealtime } from "../realtime/RealtimeProvider";
import { ReportMenu } from "../reports/ReportMenu";
import { SafeText } from "../text/SafeText";
import { Button, LinkButton } from "../ui/Button";
import { SubmitButton } from "../ui/SubmitButton";
import { describedBy } from "../ui/Field";
import { ChatImageButton, ChatImagePicker, MessageImages } from "./ChatImages";
import { DealCard } from "./DealCard";
import { DealDialog } from "./DealDialog";
import { imageCountText } from "./imageCount";
import { OfferCard } from "./OfferCard";
import { OfferDialog } from "./OfferDialog";
import { imagesBusy, readyIds, useChatImages, type PreviewImage } from "./useChatImages";
import styles from "./conversations.module.css";
import offerStyles from "./offers.module.css";

export interface MessageThreadProps {
  conversationId: string;
  /** The session member: their messages are «أنت». */
  meId: string;
  /** The other party's display name (member text). */
  otherName: string;
  initialMessages: Message[];
  /** The committed last sequence when the page was read. */
  lastSeq: number;
  /** The reader's cursor when the page was read (the separator). */
  myLastReadSeq: number;
  /** Older messages exist before the first shown one. */
  hasOlder: boolean;
  canMessage: boolean;
  /** contracts DisabledReason when canMessage is false. */
  disabledReason: string | null;
  /** Task 5.5: the reader's role; the buyer sends offers, the seller decides them. */
  role?: "buyer" | "seller";
  contextType?: "listing" | "wanted";
  /** Today's price or budget (the offer dialog's reference). */
  referenceMinor?: number | null;
  /** contracts DisabledReason of an offer now, or null when one can be sent. */
  offerReason?: string | null;
  /** Task 6.1: contracts DisabledReason of a new deal now, or null when the seller can record one. */
  dealReason?: string | null;
  /**
   * Task 6.1 (the owner's addition 1): the context was sold or found and this conversation has no
   * deal that is not cancelled: one line «بِيع هذا الإعلان» or «وُجد هذا الطلب».
   */
  closedByOther?: boolean;
  /** The /dev/ui gallery only: local messages in each state, and no request. */
  preview?: LocalMessage[];
  /** The /dev/ui gallery only: the writing box's images in each state. */
  previewImages?: PreviewImage[];
  /** DEC103: lines at the top of the scrolling area (new conversation, safety). */
  intro?: ReactNode;
}

export interface LocalMessage {
  clientId: string;
  body: string;
  /** Task 5.3: the images sent with it, in order (kept for a retry with the same key). */
  mediaIds?: readonly string[];
  state: "sending" | "failed" | "saved";
  seq?: number;
  problem?: string;
}

const REFRESH_PAGES = 10;

const OFFER_REASONS = new Set([
  "party_unavailable",
  "blocked",
  "context_closed",
  "not_buyer",
  "free_item",
  "not_negotiable",
  "no_budget",
  "pending_offer_exists",
  "account_restricted",
]);

/** The text of an offer's disabled reason (FR33: explain why). */
function offerReasonText(reason: string): string {
  return OFFER_REASONS.has(reason)
    ? t(`offers.disabled.${reason as "context_closed"}`)
    : t("offers.error.failed");
}

function problemOf(failure: ApiFailure): string {
  switch (failure.code) {
    case "NOT_FOUND":
      return t("conversations.messages.error.unavailable");
    case "FORBIDDEN":
      return t("conversations.messages.error.party");
    case "BLOCKED":
      return t("conversations.messages.error.blocked");
    case "RATE_LIMITED":
      return failure.retryAfter === null
        ? t("conversations.messages.error.failed")
        : t("conversations.messages.error.rateLimited", { wait: formatWait(failure.retryAfter) });
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("conversations.messages.error.account");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("conversations.messages.error.restricted");
    case "MEDIA_INVALID":
      return t("conversations.messages.error.media_invalid");
    case "MEDIA_NOT_READY":
      return t("conversations.messages.error.media_not_ready");
    case "VALIDATION_FAILED": {
      const code = failure.fieldErrors.find((error) => error.field === "body")?.code;
      if (code === "required" || code === "too_big" || code === "invalid_format") {
        return bodyProblem(code);
      }
      return t("conversations.messages.error.failed");
    }
    default:
      return t("conversations.messages.error.failed");
  }
}

function bodyProblem(code: string): string {
  switch (code) {
    case "too_big":
      return t("conversations.messages.error.too_big", { max: formatNumber(MESSAGE_BODY_MAX) });
    case "invalid_format":
      return t("conversations.messages.error.invalid_format");
    default:
      return t("conversations.messages.error.required");
  }
}

function newClientId(): string {
  return crypto.randomUUID();
}

function desktopPointer(): boolean {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

export function MessageThread({
  conversationId,
  meId,
  otherName,
  initialMessages,
  lastSeq: initialLastSeq,
  myLastReadSeq,
  hasOlder,
  canMessage,
  disabledReason,
  role = "buyer",
  contextType = "listing",
  referenceMinor = null,
  offerReason = null,
  dealReason = "not_seller",
  closedByOther = false,
  preview,
  previewImages,
  intro,
}: MessageThreadProps) {
  const router = useRouter();
  const images = useChatImages(conversationId, previewImages);
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [local, setLocal] = useState<LocalMessage[]>(preview ?? []);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [live, setLive] = useState<RealtimeStatus>("off");
  // Item ق5: the channel joined once; a later drop shows the small line.
  const [joined, setJoined] = useState(false);
  const realtime = useRealtime();
  const lastSeq = useRef(initialLastSeq);
  const fetching = useRef<Promise<boolean> | null>(null);
  const fetchAgain = useRef(false);
  const readSent = useRef(myLastReadSeq);
  const separatorRef = useRef<HTMLLIElement | null>(null);
  const endRef = useRef<HTMLLIElement | null>(null);

  const shownLast = messages.at(-1)?.message_seq ?? 0;
  const firstUnread = messages.find(
    (message) => message.message_seq > myLastReadSeq && message.sender_id !== meId,
  );

  // API056: the cursor follows the last shown message while the page is visible (FR64).
  useEffect(() => {
    if (preview !== undefined) return;
    const mark = () => {
      if (document.visibilityState !== "visible") return;
      if (shownLast <= readSent.current) return;
      const through = shownLast;
      readSent.current = through;
      void api
        .request(routes.api.conversationRead(conversationId), {
          method: "POST",
          body: { through_seq: through },
        })
        .then((result) => {
          if (!result.ok && readSent.current === through) readSent.current = myLastReadSeq;
        });
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => {
      document.removeEventListener("visibilitychange", mark);
    };
  }, [conversationId, myLastReadSeq, preview, shownLast]);

  /** API054 after the last known number, page by page; true when it reached the end. */
  async function fetchPages(): Promise<boolean> {
    const fetched: Message[] = [];
    let after = lastSeq.current;
    for (let page = 0; page < REFRESH_PAGES; page += 1) {
      const query = new URLSearchParams({
        after_seq: String(after),
        limit: String(MESSAGES_PAGE_MAX),
      });
      const result = await api.request<Message[]>(
        `${routes.api.conversationMessages(conversationId)}?${query.toString()}`,
        { method: "GET" },
      );
      if (!result.ok) return false;
      fetched.push(...result.data);
      const last = result.data.at(-1)?.message_seq;
      if (last !== undefined) after = last;
      const meta = result.meta as { has_more?: unknown } | undefined;
      if (meta?.has_more !== true) break;
    }
    lastSeq.current = Math.max(lastSeq.current, after);
    if (fetched.length > 0) {
      const ids = new Set(fetched.map((message) => message.client_message_id).filter(Boolean));
      setMessages((current) => {
        const known = new Set(current.map((message) => message.message_seq));
        return [...current, ...fetched.filter((message) => !known.has(message.message_seq))];
      });
      setLocal((current) => current.filter((entry) => !ids.has(entry.clientId)));
      // Item ي (task m1): the server part (the inbox beside the thread) was rendered before these
      // messages, so its card kept «لا رسائل بعد» or an old preview until a reload. A new message,
      // sent here or received, reads it again; this component's state stays.
      if (preview === undefined) router.refresh();
    }
    return true;
  }

  /**
   * One fetch at a time: an event or a click during a fetch runs one more fetch after it, so
   * nothing that came meanwhile is missed and nothing is fetched twice at once.
   */
  function fetchNewer(): Promise<boolean> {
    if (fetching.current !== null) {
      fetchAgain.current = true;
      return fetching.current;
    }
    const run = (async () => {
      let done = await fetchPages();
      while (fetchAgain.current) {
        fetchAgain.current = false;
        done = await fetchPages();
      }
      return done;
    })().finally(() => {
      fetching.current = null;
    });
    fetching.current = run;
    return run;
  }

  /** Task 5.5: one offer card's new state (after a decision here). */
  function updateOffer(offer: Offer) {
    setMessages((current) =>
      current.map((message) => (message.id === offer.message_id ? { ...message, offer } : message)),
    );
  }

  /** Task 6.1: one deal card's new state (after a confirmation or a cancellation here). */
  function updateDeal(deal: Deal) {
    setMessages((current) =>
      current.map((message) =>
        message.deal?.id === deal.id ? { ...message, deal: cardOfDeal(deal) } : message,
      ),
    );
  }

  /**
   * Task 5.5: the cards of the latest page in their state of now (offer.changed, «تحديث»), and
   * the server part of the page (capabilities, context card, today's reference). Task 6.1: the
   * deal cards too (deal.changed).
   */
  async function refreshOffers(): Promise<void> {
    if (preview !== undefined) return;
    router.refresh();
    const query = new URLSearchParams({ limit: String(MESSAGES_PAGE_MAX) });
    const result = await api.request<Message[]>(
      `${routes.api.conversationMessages(conversationId)}?${query.toString()}`,
      { method: "GET" },
    );
    if (!result.ok) return;
    const cards = new Map(
      result.data
        .filter((message) => message.offer !== null || message.deal !== null)
        .map((message) => [message.id, message]),
    );
    if (cards.size === 0) return;
    setMessages((current) =>
      current.map((message) => {
        const fresh = cards.get(message.id);
        return fresh === undefined ? message : { ...message, offer: fresh.offer, deal: fresh.deal };
      }),
    );
  }

  // Task 5.4: the private channel of this conversation. A message number beyond the last one
  // fetches the gap; a join (first or after a reconnection) fetches too (FR41).
  const fetchRef = useRef(fetchNewer);
  const offersRef = useRef(refreshOffers);
  useEffect(() => {
    fetchRef.current = fetchNewer;
    offersRef.current = refreshOffers;
  });
  const subscribeChannel = realtime.subscribe;
  // Task 5.7 (DEC92): no channel while the pair is blocked; unblocking joins again.
  const blocked = disabledReason === "blocked";
  useEffect(() => {
    if (preview !== undefined || blocked) return;
    return subscribeChannel(
      `conversation:${conversationId}`,
      (event) => {
        if (
          event.type === "message.created" &&
          typeof event.message_seq === "number" &&
          event.message_seq > lastSeq.current
        ) {
          void fetchRef.current();
        }
        // Task 5.5: an offer changed state, or the context did (contracts/realtime.md); task 6.1:
        // a deal did.
        if (
          event.type === "offer.changed" ||
          event.type === "context.changed" ||
          event.type === "deal.changed"
        ) {
          void offersRef.current();
        }
      },
      (status) => {
        setLive(status);
        if (status === "live") {
          setJoined(true);
          void fetchRef.current();
        }
      },
    );
  }, [blocked, conversationId, preview, subscribeChannel]);

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    setNotice(null);
    const before = lastSeq.current;
    const done = await fetchNewer();
    await refreshOffers();
    setRefreshing(false);
    if (!done) setNotice(t("conversations.messages.refreshFailed"));
    else if (lastSeq.current === before) setNotice(t("conversations.messages.upToDate"));
  }

  async function deliver(entry: LocalMessage) {
    setLocal((current) =>
      current.map((item) =>
        item.clientId === entry.clientId ? { ...item, state: "sending", problem: undefined } : item,
      ),
    );
    const mediaIds = entry.mediaIds ?? [];
    const result = await api.request<{ id: string; message_seq: number }>(
      routes.api.conversationMessages(conversationId),
      {
        method: "POST",
        body: {
          client_message_id: entry.clientId,
          ...(entry.body === "" ? {} : { body: entry.body }),
          ...(mediaIds.length === 0 ? {} : { media_ids: mediaIds }),
        },
      },
    );
    if (!result.ok) {
      const problem = problemOf(result);
      setLocal((current) =>
        current.map((item) =>
          item.clientId === entry.clientId ? { ...item, state: "failed", problem } : item,
        ),
      );
      return;
    }
    setLocal((current) =>
      current.map((item) =>
        item.clientId === entry.clientId
          ? { ...item, state: "saved", seq: result.data.message_seq }
          : item,
      ),
    );
    await fetchNewer();
  }

  function send() {
    if (preview !== undefined) return;
    const ids = readyIds(images.items);
    if (ids === null) {
      setFieldError(
        imagesBusy(images.items)
          ? t("conversations.messages.images.waiting")
          : t("conversations.messages.images.failedOne"),
      );
      return;
    }
    const parsed = parseMessageInput(text, ids);
    if (!parsed.ok) {
      setFieldError(
        parsed.field === "body"
          ? bodyProblem(parsed.error)
          : t("conversations.messages.error.failed"),
      );
      return;
    }
    setFieldError(undefined);
    setNotice(null);
    const entry: LocalMessage = {
      clientId: newClientId(),
      body: parsed.body ?? "",
      mediaIds: [...parsed.mediaIds],
      state: "sending",
    };
    setLocal((current) => [...current, entry]);
    setText("");
    images.clear();
    void deliver(entry);
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    send();
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!desktopPointer()) return;
    event.preventDefault();
    send();
  }

  const shownLocal = local.filter(
    (entry) => !messages.some((message) => message.client_message_id === entry.clientId),
  );

  // Owner, m2 review item 1: the conversation opens on its latest message, and a new message
  // keeps the latest in view when the member was already at the bottom or sent it. Only the
  // messages area scrolls (scrollTop, never scrollIntoView, which moves the page too). Not in the
  // /dev/ui gallery (preview).
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atBottom = useRef(true);
  const scrollOnArrival = preview === undefined;
  const lastMine = messages.at(-1)?.sender_id === meId;
  const shownCount = messages.length + shownLocal.length;
  useEffect(() => {
    const area = scrollRef.current;
    if (!scrollOnArrival || area === null) return;
    if (atBottom.current || lastMine || shownLocal.length > 0) area.scrollTop = area.scrollHeight;
  }, [scrollOnArrival, shownCount, lastMine, shownLocal.length]);
  const onScroll = () => {
    const area = scrollRef.current;
    if (area === null) return;
    atBottom.current = area.scrollHeight - area.scrollTop - area.clientHeight < 80;
  };

  const dropped = joined && live !== "live" && preview === undefined;
  const composerHintIds = describedBy("message-body", undefined, fieldError);

  return (
    <section className={styles.thread} aria-labelledby="thread-title" data-realtime={live}>
      <h2 id="thread-title" className="visually-hidden">
        {t("conversations.messages.title")}
      </h2>
      {/* The scrolling area is focusable, so a keyboard can scroll it (WCAG 2.1.1). */}
      <div
        ref={scrollRef}
        className={styles.scroll}
        tabIndex={0}
        role="region"
        aria-labelledby="thread-title"
        data-thread-scroll=""
        onScroll={onScroll}
      >
        {intro}
        {hasOlder && messages[0] !== undefined && (
          <p className={styles.older}>
            <LinkButton
              href={`${routes.conversation(conversationId)}?before=${String(messages[0].message_seq)}`}
              variant="ghost"
              size="sm"
            >
              {t("conversations.messages.older")}
            </LinkButton>
          </p>
        )}
        {messages.length === 0 && shownLocal.length === 0 ? (
          <p className={styles.emptyThread}>{t("conversations.messages.empty")}</p>
        ) : (
          <ol className={styles.messages}>
            {messages.map((message, index) => {
              const mine = message.sender_id === meId;
              const isFirstUnread = message === firstUnread;
              return (
                <MessageItem
                  key={message.message_seq}
                  mine={mine}
                  author={mine ? t("conversations.messages.mine") : otherName}
                  body={message.body ?? ""}
                  card={message.offer !== null || message.deal !== null}
                  images={
                    message.deal !== null ? (
                      <DealCard
                        deal={message.deal}
                        meId={meId}
                        contextType={contextType}
                        onChanged={(deal) => {
                          updateDeal(deal);
                          router.refresh();
                        }}
                        onStale={() => void refreshOffers()}
                        preview={preview !== undefined}
                      />
                    ) : message.offer !== null ? (
                      <OfferCard
                        offer={message.offer}
                        meId={meId}
                        otherName={otherName}
                        acceptBlocked={
                          offerReason === "context_closed" ||
                          offerReason === "party_unavailable" ||
                          offerReason === "blocked"
                            ? offerReasonText(offerReason)
                            : null
                        }
                        onChanged={(offer) => {
                          updateOffer(offer);
                          router.refresh();
                        }}
                        onStale={() => void refreshOffers()}
                        preview={preview !== undefined}
                      />
                    ) : message.attachments.length > 0 ? (
                      <MessageImages
                        conversationId={conversationId}
                        attachments={message.attachments}
                        preview={preview !== undefined}
                      />
                    ) : undefined
                  }
                  time={message.created_at}
                  report={
                    // Task 7.2 (DEC110 y, owner edit 2): the other party's text and image
                    // messages only, never cards or system lines.
                    !mine &&
                    message.sender_id !== null &&
                    (message.type === "text" || message.type === "image") ? (
                      <ReportMenu
                        variant="message"
                        targetType="message"
                        targetId={message.id}
                        menuLabel={t("reports.button.messageMenu")}
                        itemLabel={t("reports.button.message")}
                        mode="member"
                        returnTo={routes.conversation(conversationId)}
                        blockUserId={message.sender_id}
                        preview={preview !== undefined}
                      />
                    ) : undefined
                  }
                  status={mine ? "saved" : null}
                  separatorRef={isFirstUnread ? separatorRef : undefined}
                  endRef={
                    index === messages.length - 1 && shownLocal.length === 0 ? endRef : undefined
                  }
                  separator={isFirstUnread}
                />
              );
            })}
            {shownLocal.map((entry) => (
              <MessageItem
                key={entry.clientId}
                mine
                author={t("conversations.messages.mine")}
                body={entry.body}
                images={
                  (entry.mediaIds?.length ?? 0) > 0 ? (
                    <p className={styles.muted}>
                      {t("conversations.messages.images.pending", {
                        images: imageCountText(entry.mediaIds?.length ?? 0),
                      })}
                    </p>
                  ) : undefined
                }
                time={null}
                status={entry.state}
                problem={entry.problem}
                onRetry={entry.state === "failed" ? () => void deliver(entry) : undefined}
              />
            ))}
          </ol>
        )}
      </div>

      {(dropped || notice !== null) && (
        <div className={styles.liveLine} aria-live="polite">
          {dropped && (
            <>
              <WifiOff size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
              <span>{t("conversations.messages.live.dropped")}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                loading={refreshing}
                loadingLabel={t("conversations.messages.refreshing")}
                onClick={() => void refresh()}
              >
                {t("conversations.messages.refresh")}
              </Button>
            </>
          )}
          {notice !== null && <span>{notice}</span>}
        </div>
      )}

      {/* Task 5.7 (DEC95 b): while blocked, one neutral line (the box's) instead of two. Owner,
          m2 item 6: the offer button only shows when an offer can be sent, with no reason line. */}
      {!blocked && closedByOther && (
        <p className={styles.composerClosed} data-context-closed-line="">
          <Ban size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
          <span>
            {contextType === "listing"
              ? t("deals.closedLine.listing")
              : t("deals.closedLine.wanted")}
          </span>
        </p>
      )}
      {!blocked &&
        !closedByOther &&
        ((role === "buyer" && offerReason === null) ||
          (role === "seller" && dealReason === null)) && (
          <div className={offerStyles.bar}>
            {role === "buyer" && offerReason === null && (
              <OfferDialog
                conversationId={conversationId}
                contextType={contextType}
                referenceMinor={referenceMinor}
                disabledReason={null}
                onSent={() => {
                  router.refresh();
                  void fetchNewer();
                }}
                preview={preview !== undefined}
              />
            )}
            {role === "seller" && dealReason === null && (
              <DealDialog
                conversationId={conversationId}
                contextType={contextType}
                onCreated={() => {
                  router.refresh();
                  void fetchNewer();
                }}
                preview={preview !== undefined}
              />
            )}
          </div>
        )}

      {canMessage ? (
        <form method="post" className={styles.composer} onSubmit={submit}>
          <ChatImagePicker images={images} preview={preview !== undefined} />
          <div className={styles.composerRow}>
            <ChatImageButton images={images} preview={preview !== undefined} />
            <label htmlFor="message-body" className="visually-hidden">
              {t("conversations.messages.composer.label")}
            </label>
            <textarea
              id="message-body"
              name="body"
              className={styles.composerInput}
              rows={1}
              maxLength={MESSAGE_BODY_MAX}
              placeholder={t("conversations.messages.composer.placeholder")}
              // DEC91 a: with images the text is optional (else the browser refuses the empty box).
              required={images.items.length === 0}
              value={text}
              aria-invalid={fieldError === undefined ? undefined : true}
              aria-describedby={composerHintIds}
              onChange={(event) => {
                setText(event.target.value);
              }}
              onKeyDown={keyDown}
            />
            <SubmitButton
              variant="primary"
              iconOnly
              aria-label={t("conversations.messages.composer.send")}
            >
              <Send size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
            </SubmitButton>
          </div>
          {fieldError !== undefined && (
            <p id="message-body-error" className={styles.composerError}>
              <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
              {fieldError}
            </p>
          )}
        </form>
      ) : (
        // Owner review 2 of m2 (item 3): no box and no disabled «أرسل» when nothing can be sent,
        // only the one line that says so.
        <p className={styles.composerClosed} data-composer-closed="">
          <Ban size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
          <span>
            {disabledReason === "party_unavailable"
              ? t("conversations.messages.disabled.party_unavailable")
              : disabledReason === "blocked"
                ? t("conversations.messages.disabled.blocked")
                : disabledReason === "party_deleted"
                  ? t("conversations.messages.disabled.party_deleted")
                  : t("conversations.messages.error.failed")}
          </span>
        </p>
      )}
    </section>
  );
}

interface MessageItemProps {
  mine: boolean;
  /** Read by screen readers only (DEC103: no name above each message). */
  author: string;
  body: string;
  /** Task 5.3: the message's images, or the pending message's image count. */
  images?: ReactNode;
  /** Task 5.5: an offer card takes the bubble's place. */
  card?: boolean;
  time: string | null;
  /** Task 7.2: the ⋮ of the other party's message, next to its time. */
  report?: ReactNode;
  status: LocalMessage["state"] | null;
  problem?: string;
  onRetry?: () => void;
  separator?: boolean;
  separatorRef?: RefObject<HTMLLIElement | null>;
  endRef?: RefObject<HTMLLIElement | null>;
}

const metaIcon = { size: 14, strokeWidth: 2, "aria-hidden": true, focusable: "false" } as const;

function MessageItem({
  mine,
  author,
  body,
  images,
  card = false,
  time,
  report,
  status,
  problem,
  onRetry,
  separator,
  separatorRef,
  endRef,
}: MessageItemProps) {
  const newTab = t("ui.newTab");
  return (
    <>
      {separator === true && (
        <li ref={separatorRef} className={styles.separator}>
          <span>{t("conversations.messages.newSeparator")}</span>
        </li>
      )}
      <li
        ref={endRef}
        className={[mine ? styles.mine : styles.theirs, card ? styles.cardMessage : ""].join(" ")}
      >
        <p className="visually-hidden">
          <SafeText text={author} newTabLabel={newTab} links={false} />
        </p>
        {images}
        {body !== "" && (
          <p className={styles.body}>
            <SafeText text={body} newTabLabel={newTab} />
          </p>
        )}
        {/* A div: the message's ⋮ (a details) cannot sit inside a p (task 7.2). */}
        <div className={styles.messageMeta}>
          {time !== null && (
            <time dateTime={time}>
              <bdi>{formatShortDateTime(time)}</bdi>
            </time>
          )}
          {report}
          {status === "saved" && (
            <span className={styles.status}>
              <Check {...metaIcon} />
              <span className="visually-hidden">{t("conversations.messages.status.saved")}</span>
            </span>
          )}
          {status === "sending" && (
            <span className={styles.status}>
              <Clock {...metaIcon} />
              <span>{t("conversations.messages.status.sending")}</span>
            </span>
          )}
          {status === "failed" && (
            <span className={[styles.status, styles.failed].join(" ")}>
              <TriangleAlert {...metaIcon} />
              <span>{t("conversations.messages.status.failed")}</span>
            </span>
          )}
        </div>
        {problem !== undefined && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        {onRetry !== undefined && (
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            {t("conversations.messages.retry")}
          </Button>
        )}
      </li>
    </>
  );
}

/** Task 6.1: the card part of a deal read by API069 or API070. */
function cardOfDeal(deal: Deal): NonNullable<Message["deal"]> {
  return {
    id: deal.id,
    conversation_id: deal.conversation_id,
    seller_id: deal.seller_id,
    buyer_id: deal.buyer_id,
    status: deal.status,
    seller_confirmed_at: deal.seller_confirmed_at,
    buyer_confirmed_at: deal.buyer_confirmed_at,
    completed_at: deal.completed_at,
    expires_at: deal.expires_at,
    cancelled_at: deal.cancelled_at,
    cancel_reason: deal.cancel_reason,
    created_at: deal.created_at,
    version: deal.version,
    capabilities: deal.capabilities,
    reviewed_by_me: deal.reviewed_by_me,
    review_received: deal.review_received,
  };
}
