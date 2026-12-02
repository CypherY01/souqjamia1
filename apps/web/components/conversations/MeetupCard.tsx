"use client";
// Task 5.6 (FR37 to FR39, FR65, BR10, BR14, BR34, DEC94, TC47, plan/screens.md): a meetup card in
// the thread. The place (a meeting point's label, or the «مكان آخر» text as member text through
// SafeText), the time in Riyadh time, the note, the state of now in words (never color alone),
// «إلغاء متأخر», the cancellation reason, and DEC94 k's safety line. No map, link or coordinates.
//  - The recipient accepts or rejects a proposal before its time; either party cancels (after a
//    confirmation that says when it would be late) or proposes another time (BR34). Each press
//    sends API060 with the version shown and its own Idempotency-Key; a 409 reads it again.
//  - Rendered on the server too: without JavaScript the card shows, its buttons wait (task 4.0).
import { useState } from "react";
import { allowedMeetupActions, isLateCancel, type MeetupAction } from "@souq/domain";
import { t } from "@souq/i18n";
import { api } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { MeetingPointRef } from "../../lib/catalog";
import type { Meetup } from "../../lib/meetups/meetups";
import { routes } from "../../lib/routes";
import { SafeText } from "../text/SafeText";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { DateTimeText } from "../ui/Display";
import { MeetupDialog, meetupProblem } from "./MeetupDialog";
import styles from "./offers.module.css";

export interface MeetupCardProps {
  meetup: Meetup;
  meId: string;
  otherName: string;
  /** The server's time of the page (the actions of now). */
  now: string;
  /** Why an acceptance cannot be sent now (closed context, hidden party), or null. */
  acceptBlocked: string | null;
  /** For «اقترح موعداً آخر»; null when a new proposal cannot be sent now. */
  points: readonly MeetingPointRef[];
  proposeBlocked: string | null;
  onChanged?: (meetup: Meetup) => void;
  onStale?: () => void;
  preview?: boolean;
}

export function MeetupCard({
  meetup,
  meId,
  otherName,
  now,
  acceptBlocked,
  points,
  proposeBlocked,
  onChanged,
  onStale,
  preview = false,
}: MeetupCardProps) {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState<MeetupAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = meetup.proposer_id === meId;
  const at = new Date(meetup.scheduled_at);
  const clock = new Date(now);
  const actions = allowedMeetupActions(meetup.status, meetup.recipient_id === meId, at, clock);
  const newTab = t("ui.newTab");

  async function act(action: MeetupAction) {
    if (preview || busy !== null) return;
    setBusy(action);
    setProblem(null);
    const result = await api.request<Meetup>(routes.api.meetup(meetup.id), {
      method: "PATCH",
      body: { action, expected_version: meetup.version },
      idempotencyKey: crypto.randomUUID(),
    });
    setBusy(null);
    if (!result.ok) {
      setProblem(meetupProblem(result));
      if (result.code === "STATE_CONFLICT" || result.code === "CONTEXT_CLOSED") onStale?.();
      return;
    }
    onChanged?.(result.data);
  }

  return (
    <div className={styles.card} data-meetup-status={meetup.status}>
      <div className={styles.head}>
        <p className={styles.title}>
          {mine ? (
            t("meetups.card.fromYou")
          ) : (
            <SafeText
              text={t("meetups.card.fromOther", { name: otherName })}
              newTabLabel={newTab}
              links={false}
            />
          )}
        </p>
        <Badge variant="neutral">{t(`meetups.card.status.${meetup.status}`)}</Badge>
      </div>
      <p>
        <span className={styles.muted}>{t("meetups.card.place")}</span>{" "}
        {meetup.location !== null ? (
          <SafeText text={meetup.location.label_ar} newTabLabel={newTab} links={false} />
        ) : (
          <SafeText text={meetup.place_text ?? ""} newTabLabel={newTab} links={false} />
        )}
      </p>
      <p>
        <span className={styles.muted}>{t("meetups.card.time")}</span>{" "}
        <DateTimeText value={meetup.scheduled_at} />{" "}
        <span className={styles.muted}>{t("meetups.card.timezone")}</span>
      </p>
      {meetup.note !== null && (
        <p>
          <span className={styles.muted}>{t("meetups.card.note")}</span>{" "}
          <SafeText text={meetup.note} newTabLabel={newTab} />
        </p>
      )}
      {meetup.replaces_id !== null && <p className={styles.muted}>{t("meetups.card.replaced")}</p>}
      {meetup.status === "cancelled" && meetup.cancel_reason !== null && (
        <p>
          {t(`meetups.card.cancelReason.${meetup.cancel_reason}`)}
          {meetup.late_cancel && (
            <>
              {" "}
              <Badge variant="neutral">{t("meetups.card.late")}</Badge>
            </>
          )}
        </p>
      )}
      <p className={styles.notice}>{t("meetups.safety.card")}</p>
      {actions.length > 0 && (
        <div className={styles.actions}>
          {actions.includes("accept") && (
            <Button
              variant="primary"
              preparing={!hydrated}
              disabled={preview}
              disabledReason={acceptBlocked ?? undefined}
              loading={busy === "accept"}
              loadingLabel={t("meetups.actions.working")}
              onClick={() => void act("accept")}
            >
              {t("meetups.actions.accept")}
            </Button>
          )}
          {actions.includes("reject") && (
            <Button
              variant="secondary"
              preparing={!hydrated}
              disabled={preview}
              loading={busy === "reject"}
              loadingLabel={t("meetups.actions.working")}
              onClick={() => void act("reject")}
            >
              {t("meetups.actions.reject")}
            </Button>
          )}
          {actions.includes("cancel") &&
            (hydrated && !preview ? (
              <Dialog
                triggerLabel={t("meetups.actions.cancel")}
                title={t("meetups.actions.cancelTitle")}
                closeLabel={t("meetups.actions.back")}
                actions={
                  <Button
                    variant="danger"
                    loading={busy === "cancel"}
                    loadingLabel={t("meetups.actions.working")}
                    onClick={(event) => {
                      // Closes the Dialog (its form is method="dialog"), then acts.
                      event.currentTarget.closest("dialog")?.close();
                      void act("cancel");
                    }}
                  >
                    {t("meetups.actions.cancelConfirm")}
                  </Button>
                }
              >
                <p>{t("meetups.actions.cancelBody")}</p>
                {isLateCancel(at, new Date()) && <p>{t("meetups.actions.cancelLate")}</p>}
              </Dialog>
            ) : (
              <Button variant="secondary" preparing={!hydrated} disabled={preview}>
                {t("meetups.actions.cancel")}
              </Button>
            ))}
          {actions.includes("cancel") && at.getTime() > clock.getTime() && (
            <MeetupDialog
              conversationId={meetup.conversation_id}
              points={points}
              disabledReason={proposeBlocked}
              replacesId={meetup.id}
              onSent={() => onStale?.()}
              preview={preview}
            />
          )}
        </div>
      )}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
