"use client";
// /account/blocks (task 5.7, FR63, BR16, API064, API063, DEC95): the member's own block list.
//  - Each row: the member (a hidden member by name only, without a link, DEC89), the date of the
//    block, and «رفع الحظر» confirmed first (nothing cancelled comes back; the other party's own
//    block stays, TC49). After the server's 204 the row leaves the list, focus goes to the heading
//    and a polite status line says it.
//  - «المزيد» is a link to the next page (?cursor=), so it works without JavaScript; once React
//    runs it fetches API064 and adds the rows.
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { t } from "@souq/i18n";
import { api } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { BlockItem } from "../../lib/blocks/blocks";
import { routes } from "../../lib/routes";
import { MemberSummary } from "../profile/MemberSummary";
import { Alert } from "../ui/Alert";
import { Button, buttonClassName } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { DateText } from "../ui/Display";
import { EmptyState } from "../ui/States";
import { blockProblem } from "./BlockControl";
import styles from "./conversations.module.css";

export interface BlocksListProps {
  initialItems: BlockItem[];
  initialCursor: string | null;
  /** The /dev/ui gallery only: no request. */
  preview?: boolean;
}

export function BlocksList({ initialItems, initialCursor, preview = false }: BlocksListProps) {
  const [items, setItems] = useState(initialItems);
  const [cursor, setCursor] = useState(initialCursor);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [focusHeading, setFocusHeading] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const hydrated = useHydrated();

  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);

  async function unblock(id: string) {
    if (preview || busy !== null) return;
    setBusy(id);
    setProblem(null);
    const result = await api.request(routes.api.block(id), { method: "DELETE" });
    setBusy(null);
    if (!result.ok) {
      setProblem(blockProblem(result));
      return;
    }
    setItems((current) => current.filter((item) => item.user.id !== id));
    setStatus(t("blocks.unblock.done"));
    setFocusHeading(true);
  }

  async function loadMore(event: MouseEvent<HTMLAnchorElement>) {
    if (cursor === null || preview) return;
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setProblem(null);
    const params = new URLSearchParams({ cursor });
    const result = await api.request<BlockItem[]>(`${routes.api.myBlocks}?${params.toString()}`, {
      method: "GET",
    });
    setLoading(false);
    if (!result.ok) {
      setProblem(t("blocks.list.errorBody"));
      return;
    }
    const next = result.meta?.next_cursor;
    setItems([...items, ...result.data]);
    setCursor(typeof next === "string" ? next : null);
  }

  return (
    <div className={styles.blocksList} data-hydrated={hydrated ? "true" : undefined}>
      <h2 ref={heading} tabIndex={-1}>
        {t("blocks.list.title")}
      </h2>
      <p className={styles.muted} aria-live="polite">
        {status}
      </p>
      {problem !== null && (
        <Alert variant="danger" title={t("blocks.error.failed")} live>
          <p>{problem}</p>
        </Alert>
      )}
      {items.length === 0 ? (
        <EmptyState headingLevel={3} title={t("blocks.list.empty")} body={t("blocks.list.intro")} />
      ) : (
        <ul className={styles.blockRows}>
          {items.map((item) => (
            <li key={item.user.id} className={styles.blockRow}>
              <MemberSummary member={item.user} showRating={false} linked={item.available} />
              <p className={styles.muted}>
                {t("blocks.list.since")} <DateText value={item.created_at} />
              </p>
              <Dialog
                triggerLabel={t("blocks.unblock.open")}
                title={t("blocks.unblock.title")}
                closeLabel={t("blocks.unblock.cancel")}
                actions={
                  <Button
                    variant="primary"
                    loading={busy === item.user.id}
                    loadingLabel={t("blocks.unblock.submitting")}
                    onClick={(event) => {
                      event.currentTarget.closest("dialog")?.close();
                      void unblock(item.user.id);
                    }}
                  >
                    {t("blocks.unblock.confirm")}
                  </Button>
                }
              >
                <p>{t("blocks.unblock.body")}</p>
              </Dialog>
            </li>
          ))}
        </ul>
      )}
      {cursor !== null && (
        <p>
          <a
            className={buttonClassName("secondary")}
            href={`${routes.account.blocks}?${new URLSearchParams({ cursor }).toString()}`}
            onClick={(event) => void loadMore(event)}
            aria-disabled={loading ? true : undefined}
          >
            {loading ? t("blocks.list.loading") : t("blocks.list.more")}
          </a>
        </p>
      )}
    </div>
  );
}
