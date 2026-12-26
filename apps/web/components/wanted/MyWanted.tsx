"use client";

// Task 4.6, «طلباتي» (plan/screens.md, FR27, UC09, DEC19, DEC87): one tab of the member's requests
// with what each one allows now (allowedWantedActions, @souq/domain).
//  - Every request shows its end (active) or its closure, and whether it can be reopened and until
//    when (reopen_available_until, computed by the server).
//  - Hidden by moderation: the label in text and no action at all.
//  - «وجدت ما أريد», «إغلاق» and «إعادة فتح» ask first in a Dialog: reopening is possible once only.
//  - A done action takes the request out of the tab and says where it went. A refusal stays under
//    its request: STATE_CONFLICT with a refresh link, DEADLINE_PASSED, LIMIT_REACHED, FORBIDDEN,
//    NOT_FOUND.
//  - «أظهر المزيد» is a link to the next page (works without JavaScript); with React it fetches
//    API044 and adds the cards, keeping them on a failure.
import {
  allowedWantedActions,
  canEditWanted,
  wantedReopenedExpiry,
  type WantedAction,
} from "@souq/domain";
import { formatDate, t } from "@souq/i18n";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { api, type ApiFailure } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import { routes } from "../../lib/routes";
import type { OwnerWanted } from "../../lib/wanted/manage";
import { HiddenNotice } from "../moderation/HiddenNotice";
import { SafeText } from "../text/SafeText";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button, buttonClassName, LinkButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { DateText } from "../ui/Display";
import { Budget } from "./WantedCard";
import styles from "./wanted.module.css";

interface MyWantedProps {
  tab: OwnerWanted["status"];
  initialItems: OwnerWanted[];
  initialCursor: string | null;
  /** The server's time of the page, as ISO text. */
  now: string;
  /** CONTACT_EMAIL, for a hidden one (DEC115 w). */
  contactEmail: string;
}

type LoadState = { kind: "idle" } | { kind: "loading" } | { kind: "failed" };

interface Done {
  action: WantedAction;
  tab: OwnerWanted["status"];
}

function tabHref(tab: string, cursor?: string): string {
  const params = new URLSearchParams({ status: tab });
  if (cursor !== undefined) params.set("cursor", cursor);
  return `${routes.account.wanted}?${params.toString()}`;
}

function refusalText(failure: ApiFailure): string {
  switch (failure.code) {
    case "STATE_CONFLICT":
      return t("wanted.mine.failure.conflict");
    case "DEADLINE_PASSED":
      return t("wanted.mine.failure.deadline");
    case "LIMIT_REACHED":
      return t("wanted.mine.failure.limit");
    case "FORBIDDEN":
      return t("wanted.mine.failure.forbidden");
    case "NOT_FOUND":
      return t("wanted.mine.failure.notFound");
    default:
      return t("wanted.mine.failure.failed");
  }
}

function ReopenNote({ item, now }: { item: OwnerWanted; now: number }) {
  if (item.status === "active") {
    return item.reopen_count > 0 ? (
      <p className={styles.note}>{t("wanted.mine.card.reopenedOnce")}</p>
    ) : null;
  }
  if (item.reopen_available_until !== null && Date.parse(item.reopen_available_until) > now) {
    return (
      <p className={styles.note}>
        {t("wanted.mine.card.reopenUntil", { date: formatDate(item.reopen_available_until) })}
      </p>
    );
  }
  return (
    <p className={styles.note}>
      {item.reopen_count > 0
        ? t("wanted.mine.card.reopenUsed")
        : t("wanted.mine.card.reopenExpired")}
    </p>
  );
}

interface ConfirmProps {
  action: WantedAction;
  item: OwnerWanted;
  busy: boolean;
  now: number;
  onAction: (item: OwnerWanted, action: WantedAction) => void;
}

function Confirm({ action, item, busy, now, onAction }: ConfirmProps) {
  const title = item.title;
  const body =
    action === "found"
      ? t("wanted.mine.confirm.foundBody")
      : action === "close"
        ? t("wanted.mine.confirm.closeBody")
        : t("wanted.mine.confirm.reopenBody", {
            date: formatDate(wantedReopenedExpiry(new Date(now).toISOString(), item.created_at)),
          });
  return (
    <Dialog
      triggerLabel={t(`wanted.mine.actions.${action}`)}
      triggerVariant={action === "found" ? "primary" : "secondary"}
      title={t(`wanted.mine.confirm.${action}Title`)}
      closeLabel={t("wanted.mine.actions.cancel")}
      actions={
        <Button
          variant={action === "close" ? "danger" : "primary"}
          loading={busy}
          onClick={(event) => {
            // Closes the Dialog (its form is method="dialog"), then acts.
            event.currentTarget.closest("dialog")?.close();
            onAction(item, action);
          }}
        >
          {t(`wanted.mine.confirm.${action}Confirm`)}
        </Button>
      }
    >
      <p>
        <SafeText text={title} newTabLabel={t("ui.newTab")} links={false} />
      </p>
      <p>{body}</p>
    </Dialog>
  );
}

interface ItemProps {
  contactEmail: string;
  item: OwnerWanted;
  now: number;
  busy: boolean;
  failure: ApiFailure | null;
  onAction: (item: OwnerWanted, action: WantedAction) => void;
  index: number;
}

function Item({ contactEmail, item, now, busy, failure, onAction, index }: ItemProps) {
  const actions = allowedWantedActions(item, now);
  const title = item.title;
  return (
    <li className={styles.item} data-index={index} tabIndex={-1}>
      <article className={styles.mine}>
        <h2>
          <SafeText text={title} newTabLabel={t("ui.newTab")} links={false} />
        </h2>
        <p className={styles.budget}>
          <span className="visually-hidden">{t("wanted.card.budget")} </span>
          <Budget budget={item.budget_minor} />
        </p>
        <p className={styles.badges}>
          {item.urgent && <Badge variant="condition">{t("wanted.card.urgent")}</Badge>}
          <Badge variant="neutral">{item.category.label_ar}</Badge>
        </p>
        <p className={styles.note}>
          {t("wanted.mine.card.published")} <DateText value={item.created_at} />
        </p>
        {item.status === "active" ? (
          <p className={styles.note}>
            {t("wanted.mine.card.expires")} <DateText value={item.expires_at} />
          </p>
        ) : (
          item.closed_at !== null && (
            <p className={styles.note}>
              {item.status === "found"
                ? t("wanted.mine.card.foundOn")
                : t("wanted.mine.card.closedOn")}{" "}
              <DateText value={item.closed_at} />{" "}
              {item.closed_reason === "expired" && t("wanted.mine.card.expired")}
              {item.closed_reason === "owner" && t("wanted.mine.card.ownerClosed")}
            </p>
          )
        )}
        {item.moderation_hidden ? (
          <HiddenNotice
            type="wanted"
            reason={item.moderation_reason}
            contactEmail={contactEmail}
            className={styles.hidden}
            noteClassName={styles.note}
          />
        ) : (
          <ReopenNote item={item} now={now} />
        )}
        <div
          className={styles.actions}
          role="group"
          aria-label={t("wanted.mine.card.actionsLabel", { title })}
        >
          {!item.moderation_hidden && (
            <LinkButton
              href={routes.wantedItem(item.id)}
              variant="ghost"
              aria-label={t("wanted.mine.actions.viewOf", { title })}
            >
              {t("wanted.mine.actions.view")}
            </LinkButton>
          )}
          {canEditWanted(item) && (
            <LinkButton
              href={routes.wantedEdit(item.id)}
              variant="secondary"
              aria-label={t("wanted.mine.actions.editOf", { title })}
            >
              {t("wanted.mine.actions.edit")}
            </LinkButton>
          )}
          {actions.map((action) => (
            <Confirm
              key={action}
              action={action}
              item={item}
              busy={busy}
              now={now}
              onAction={onAction}
            />
          ))}
        </div>
        {failure !== null && (
          <Alert variant="danger" title={t("wanted.mine.failure.title")} live>
            <p>{refusalText(failure)}</p>
            {failure.code === "STATE_CONFLICT" && (
              <p>
                <a href={tabHref(item.status)}>{t("wanted.mine.failure.refresh")}</a>
              </p>
            )}
          </Alert>
        )}
      </article>
    </li>
  );
}

export function MyWanted({ tab, initialItems, initialCursor, now, contactEmail }: MyWantedProps) {
  const [items, setItems] = useState(initialItems);
  const [cursor, setCursor] = useState(initialCursor);
  const [load, setLoad] = useState<LoadState>({ kind: "idle" });
  const [busy, setBusy] = useState<string | null>(null);
  const [failures, setFailures] = useState<ReadonlyMap<string, ApiFailure>>(new Map());
  const [done, setDone] = useState<Done | null>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const hydrated = useHydrated();
  const time = Date.parse(now);

  useEffect(() => {
    if (focusIndex === null) return;
    container.current?.querySelector<HTMLElement>(`[data-index="${String(focusIndex)}"]`)?.focus();
  }, [focusIndex]);

  async function act(item: OwnerWanted, action: WantedAction): Promise<void> {
    if (busy !== null) return;
    setBusy(item.id);
    setDone(null);
    const result = await api.request<OwnerWanted>(routes.api.wantedTransition(item.id), {
      method: "POST",
      body: { action, expected_version: item.version },
    });
    setBusy(null);
    if (result.ok) {
      setItems((current) => current.filter((other) => other.id !== item.id));
      setFailures((current) => {
        const next = new Map(current);
        next.delete(item.id);
        return next;
      });
      setDone({ action, tab: result.data.status });
      doneRef.current?.focus();
      return;
    }
    setFailures((current) => new Map(current).set(item.id, result));
  }

  async function loadMore(event: MouseEvent<HTMLAnchorElement>): Promise<void> {
    if (cursor === null) return;
    event.preventDefault();
    if (load.kind === "loading") return;
    setLoad({ kind: "loading" });
    const params = new URLSearchParams({ status: tab, cursor });
    const result = await api.request<OwnerWanted[]>(`${routes.api.myWanted}?${params.toString()}`, {
      method: "GET",
    });
    if (!result.ok) {
      setLoad({ kind: "failed" });
      return;
    }
    const next = result.meta?.next_cursor;
    setFocusIndex(items.length);
    setItems([...items, ...result.data]);
    setCursor(typeof next === "string" ? next : null);
    setLoad({ kind: "idle" });
  }

  return (
    <div ref={container} className={styles.results} data-hydrated={hydrated ? "true" : undefined}>
      <div ref={doneRef} tabIndex={-1}>
        {done !== null && (
          <Alert variant="success" title={t(`wanted.mine.done.${done.action}`)} live>
            <p>
              <a href={tabHref(done.tab)}>{t("wanted.mine.done.open")}</a>
            </p>
          </Alert>
        )}
      </div>
      {items.length > 0 && (
        <ul className={styles.list}>
          {items.map((item, index) => (
            <Item
              contactEmail={contactEmail}
              key={item.id}
              item={item}
              now={time}
              busy={busy === item.id}
              failure={failures.get(item.id) ?? null}
              onAction={(target, action) => {
                void act(target, action);
              }}
              index={index}
            />
          ))}
        </ul>
      )}
      <div className={styles.more}>
        {load.kind === "failed" && (
          <Alert variant="danger" title={t("wanted.mine.states.loadMoreFailed")} live>
            <p>{t("wanted.mine.states.errorBody")}</p>
          </Alert>
        )}
        {cursor !== null ? (
          <a
            className={buttonClassName("secondary")}
            href={tabHref(tab, cursor)}
            onClick={(event) => void loadMore(event)}
            aria-disabled={load.kind === "loading" ? true : undefined}
          >
            {load.kind === "loading"
              ? t("ui.loading")
              : load.kind === "failed"
                ? t("wanted.mine.states.retry")
                : t("wanted.mine.states.loadMore")}
          </a>
        ) : (
          items.length > 0 && <p className={styles.end}>{t("wanted.mine.states.end")}</p>
        )}
        <p className="visually-hidden" role="status">
          {focusIndex === null ? "" : t("wanted.mine.states.added")}
        </p>
      </div>
    </div>
  );
}
