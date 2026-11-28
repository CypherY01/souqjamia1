"use client";
// The cards of /wanted (task 4.6, FR25, DEC87, RL04), as the market's (task 4.3):
//  - With a query, the "exact" cards first, then «نتائج قريبة من بحثك» before the first "close"
//    one.
//  - «أظهر المزيد» is a link to the next page (?cursor=), so it works without JavaScript. Once
//    React runs, it fetches the next page from API042 and adds the cards. A failure or a 429 keeps
//    every card already shown, with the message under them.
//  - Focus moves to the first new card, and a polite status line says more were added.
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { formatWait, t } from "@souq/i18n";
import { api } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import { routes } from "../../lib/routes";
import type { WantedCard as Card } from "../../lib/wanted/public";
import { Alert } from "../ui/Alert";
import { buttonClassName } from "../ui/Button";
import { WantedCard } from "./WantedCard";
import styles from "./wanted.module.css";

interface WantedResultsProps {
  initialCards: Card[];
  initialCursor: string | null;
  /** The page's filters as a URL query, without the cursor. */
  query: string;
  /** The server's time of the page, as ISO text. */
  now: string;
}

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "limited"; retryAfter: number };

function withCursor(base: string, query: string, cursor: string): string {
  const params = new URLSearchParams(query);
  params.set("cursor", cursor);
  return `${base}?${params.toString()}`;
}

function CardList({ cards, first, now }: { cards: Card[]; first: number; now: Date }) {
  return (
    <ul className={styles.grid}>
      {cards.map((card, index) => (
        <li key={card.id} data-index={first + index} tabIndex={-1} className={styles.item}>
          <WantedCard card={card} now={now} />
        </li>
      ))}
    </ul>
  );
}

export function WantedResults({ initialCards, initialCursor, query, now }: WantedResultsProps) {
  const [cards, setCards] = useState(initialCards);
  const [cursor, setCursor] = useState(initialCursor);
  const [state, setState] = useState<LoadState>({ kind: "idle" });
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const time = new Date(now);
  const hydrated = useHydrated();

  useEffect(() => {
    if (focusIndex === null) return;
    container.current?.querySelector<HTMLElement>(`[data-index="${String(focusIndex)}"]`)?.focus();
  }, [focusIndex]);

  async function loadMore(event: MouseEvent<HTMLAnchorElement>) {
    if (cursor === null) return;
    event.preventDefault();
    if (state.kind === "loading") return;
    setState({ kind: "loading" });
    const result = await api.request<Card[]>(withCursor(routes.api.wanted, query, cursor), {
      method: "GET",
    });
    if (!result.ok) {
      setState(
        result.code === "RATE_LIMITED" && result.retryAfter !== null
          ? { kind: "limited", retryAfter: result.retryAfter }
          : { kind: "failed" },
      );
      return;
    }
    const next = result.meta?.next_cursor;
    setFocusIndex(cards.length);
    setCards([...cards, ...result.data]);
    setCursor(typeof next === "string" ? next : null);
    setState({ kind: "idle" });
  }

  const firstClose = cards.findIndex((card) => card.match === "close");
  const exact = firstClose === -1 ? cards : cards.slice(0, firstClose);
  const close = firstClose === -1 ? [] : cards.slice(firstClose);

  return (
    <div ref={container} className={styles.results} data-hydrated={hydrated ? "true" : undefined}>
      {exact.length > 0 && <CardList cards={exact} first={0} now={time} />}
      {close.length > 0 && (
        <section aria-labelledby="close-wanted" className={styles.close}>
          <h2 id="close-wanted">{t("wanted.list.closeTitle")}</h2>
          <p className={styles.closeHint}>{t("wanted.list.closeHint")}</p>
          <CardList cards={close} first={exact.length} now={time} />
        </section>
      )}
      <div className={styles.more}>
        {state.kind === "failed" && (
          <Alert variant="danger" title={t("wanted.list.loadMoreFailed")} live>
            <p>{t("wanted.list.errorBody")}</p>
          </Alert>
        )}
        {state.kind === "limited" && (
          <Alert variant="warning" title={t("wanted.list.rateLimitedTitle")} live>
            <p>{t("wanted.list.rateLimitedBody", { wait: formatWait(state.retryAfter) })}</p>
          </Alert>
        )}
        {cursor !== null ? (
          <a
            className={buttonClassName("secondary")}
            href={withCursor(routes.wanted, query, cursor)}
            onClick={(event) => void loadMore(event)}
            aria-disabled={state.kind === "loading" ? true : undefined}
          >
            {state.kind === "loading"
              ? t("ui.loading")
              : state.kind === "idle"
                ? t("wanted.list.loadMore")
                : t("wanted.list.retry")}
          </a>
        ) : (
          cards.length > 0 && <p className={styles.end}>{t("wanted.list.end")}</p>
        )}
        <p className="visually-hidden" role="status">
          {focusIndex === null ? "" : t("wanted.list.added")}
        </p>
      </div>
    </div>
  );
}
