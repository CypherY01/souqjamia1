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
//  - Task 5.6 (FR37 to FR39, DEC94): a meetup message shows its card (MeetupCard); each party
//    has «اقترح لقاءً» (MeetupDialog), disabled with the reason. meetup.changed does what
//    offer.changed does.
//  - Task 5.7 (BR30, DEC92, DEC95 b): a block in either direction (reason blocked) shows the same
//    neutral line to both parties instead of the box, disables offers, meetups and acceptances, and
//    leaves the channel (the server refuses the join too); the history stays readable.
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
import { formatDateTime, formatNumber, formatWait, t } from "@souq/i18n";
import { useRouter } from "next/navigation";
import { api, type ApiFailure } from "../../lib/client/api";
import type { RealtimeStatus } from "../../lib/client/realtime";
import type { Message } from "../../lib/conversations/messages";
import type { MeetingPointRef } from "../../lib/catalog";
import type { Meetup } from "../../lib/meetups/meetups";
import type { Offer } from "../../lib/offers/offers";
import { routes } from "../../lib/routes";
import { useRealtime } from "../realtime/RealtimeProvider";
import { SafeText } from "../text/SafeText";
import { Button, LinkButton } from "../ui/Button";
import { SubmitButton } from "../ui/SubmitButton";
import { TextArea } from "../ui/TextArea";
import { ChatImagePicker, MessageImages } from "./ChatImages";
import { imageCountText } from "./imageCount";
import { MeetupCard } from "./MeetupCard";
import { MeetupDialog } from "./MeetupDialog";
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
  /** Task 5.6: the active meeting points (may be empty, DEC94 a). */
  points?: readonly MeetingPointRef[];
  /** contracts DisabledReason of a meetup proposal now, or null. */
  meetupReason?: string | null;
  /** The server's time of the page (the meetup cards' actions). */
  now?: string;
  /** The /dev/ui gallery only: local messages in each state, and no request. */
  preview?: LocalMessage[];
  /** The /dev/ui gallery only: the writing box's images in each state. */
  previewImages?: PreviewImage[];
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

const MEETUP_REASONS = new Set([
  "party_unavailable",
  "blocked",
  "context_closed",
  "meetup_limit_reached",
  "account_restricted",
]);

/** Task 5.6: the text of a meetup proposal's disabled reason. */
function meetupReasonText(reason: string): string {
  return MEETUP_REASONS.has(reason)
    ? t(`meetups.disabled.${reason as "context_closed"}`)
    : t("meetups.error.failed");
}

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
  points = [],
  meetupReason = null,
  now = "1970-01-01T00:00:00.000Z",
  preview,
  previewImages,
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

  // On arrival: the first new message, else the latest one, in view. Not in the /dev/ui gallery
  // (preview): the page would move under other controls there.
  const scrollOnArrival = preview === undefined;
  useEffect(() => {
    if (!scrollOnArrival) return;
    (separatorRef.current ?? endRef.current)?.scrollIntoView({ block: "center" });
  }, [scrollOnArrival]);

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
  function updateMeetup(meetup: Meetup) {
    setMessages((current) =>
      current.map((message) =>
        message.id === meetup.message_id ? { ...message, meetup } : message,
      ),
    );
  }

  function updateOffer(offer: Offer) {
    setMessages((current) =>
      current.map((message) => (message.id === offer.message_id ? { ...message, offer } : message)),
    );
  }

  /**
   * Task 5.5: the cards of the latest page in their state of now (offer.changed, «تحديث»), and
   * the server part of the page (capabilities, context card, today's reference).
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
    // Task 5.6: the meetup cards too.
    const cards = new Map(
      result.data
        .filter((message) => message.offer !== null || message.meetup !== null)
        .map((message) => [message.id, message]),
    );
    if (cards.size === 0) return;
    setMessages((current) =>
      current.map((message) => {
        const fresh = cards.get(message.id);
        return fresh === undefined
          ? message
          : { ...message, offer: fresh.offer, meetup: fresh.meetup };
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
        // Task 5.5: an offer changed state, or the context did (contracts/realtime.md).
        if (
          event.type === "offer.changed" ||
          event.type === "meetup.changed" ||
          event.type === "context.changed"
        ) {
          void offersRef.current();
        }
      },
      (status) => {
        setLive(status);
        if (status === "live") void fetchRef.current();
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

  return (
    <section className={styles.thread} aria-labelledby="thread-title">
      <h2 id="thread-title" className="visually-hidden">
        {t("conversations.messages.title")}
      </h2>
      {hasOlder && messages[0] !== undefined && (
        <p className={styles.older}>
          <LinkButton
            href={`${routes.conversation(conversationId)}?before=${String(messages[0].message_seq)}`}
            variant="ghost"
          >
            {t("conversations.messages.older")}
          </LinkButton>
        </p>
      )}
      {messages.length === 0 && shownLocal.length === 0 ? (
        <p className={styles.muted}>{t("conversations.messages.empty")}</p>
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
                images={
                  message.meetup !== null ? (
                    <MeetupCard
                      meetup={message.meetup}
                      meId={meId}
                      otherName={otherName}
                      now={now}
                      acceptBlocked={
                        meetupReason === "context_closed" ||
                        meetupReason === "party_unavailable" ||
                        meetupReason === "blocked"
                          ? meetupReasonText(meetupReason)
                          : null
                      }
                      points={points}
                      proposeBlocked={
                        meetupReason === null || meetupReason === "meetup_limit_reached"
                          ? null
                          : meetupReasonText(meetupReason)
                      }
                      onChanged={(meetup) => {
                        updateMeetup(meetup);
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

      <div className={styles.threadTools}>
        <Button
          type="button"
          variant="secondary"
          loading={refreshing}
          loadingLabel={t("conversations.messages.refreshing")}
          onClick={() => void refresh()}
          disabled={preview !== undefined}
        >
          {t("conversations.messages.refresh")}
        </Button>
        <p className={styles.muted} aria-live="polite" data-realtime={live}>
          {live === "live"
            ? t("conversations.messages.live.on")
            : live === "connecting"
              ? t("conversations.messages.live.connecting")
              : t("conversations.messages.live.off")}
        </p>
        {notice !== null && (
          <p className={styles.muted} aria-live="polite">
            {notice}
          </p>
        )}
      </div>

      {/* Task 5.7 (DEC95 b): while blocked, one neutral line (the box's) instead of three. */}
      {!blocked && (
        <div className={offerStyles.bar}>
          <MeetupDialog
            conversationId={conversationId}
            points={points}
            disabledReason={meetupReason === null ? null : meetupReasonText(meetupReason)}
            onSent={() => {
              router.refresh();
              void fetchNewer();
            }}
            preview={preview !== undefined}
          />
        </div>
      )}

      {!blocked && role === "buyer" && (
        <div className={offerStyles.bar}>
          <OfferDialog
            conversationId={conversationId}
            contextType={contextType}
            referenceMinor={referenceMinor}
            disabledReason={offerReason === null ? null : offerReasonText(offerReason)}
            onSent={() => {
              router.refresh();
              void fetchNewer();
            }}
            preview={preview !== undefined}
          />
        </div>
      )}

      {canMessage ? (
        <form method="post" className={styles.composer} onSubmit={submit}>
          <TextArea
            id="message-body"
            name="body"
            label={t("conversations.messages.composer.label")}
            hint={t("conversations.messages.composer.hint")}
            maxChars={MESSAGE_BODY_MAX}
            rows={3}
            // DEC91 a: with images the text is optional (else the browser refuses the empty box).
            optional={images.items.length > 0}
            value={text}
            error={fieldError}
            onChange={(event) => {
              setText(event.target.value);
            }}
            onKeyDown={keyDown}
          />
          <ChatImagePicker images={images} preview={preview !== undefined} />
          <SubmitButton variant="primary">{t("conversations.messages.composer.send")}</SubmitButton>
        </form>
      ) : (
        <div className={styles.composer}>
          <Button
            variant="primary"
            disabledReason={
              disabledReason === "party_unavailable"
                ? t("conversations.messages.disabled.party_unavailable")
                : disabledReason === "blocked"
                  ? t("conversations.messages.disabled.blocked")
                  : t("conversations.messages.error.failed")
            }
          >
            {t("conversations.messages.composer.send")}
          </Button>
        </div>
      )}
    </section>
  );
}

interface MessageItemProps {
  mine: boolean;
  author: string;
  body: string;
  /** Task 5.3: the message's images, or the pending message's image count. */
  images?: ReactNode;
  time: string | null;
  status: LocalMessage["state"] | null;
  problem?: string;
  onRetry?: () => void;
  separator?: boolean;
  separatorRef?: RefObject<HTMLLIElement | null>;
  endRef?: RefObject<HTMLLIElement | null>;
}

function MessageItem({
  mine,
  author,
  body,
  images,
  time,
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
      <li ref={endRef} className={mine ? styles.mine : styles.theirs}>
        <p className={styles.author}>
          <SafeText text={author} newTabLabel={newTab} links={false} />
        </p>
        {images}
        {body !== "" && (
          <p className={styles.body}>
            <SafeText text={body} newTabLabel={newTab} />
          </p>
        )}
        <p className={styles.messageMeta}>
          {time !== null && (
            <time dateTime={time}>
              <bdi>{formatDateTime(time)}</bdi>
            </time>
          )}
          {status !== null && (
            <span className={status === "failed" ? styles.failed : undefined}>
              {t(`conversations.messages.status.${status}`)}
            </span>
          )}
        </p>
        {problem !== undefined && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        {onRetry !== undefined && (
          <Button type="button" variant="secondary" onClick={onRetry}>
            {t("conversations.messages.retry")}
          </Button>
        )}
      </li>
    </>
  );
}
