"use client";
// Task 5.6 (FR37, FR38, BR10, BR14, DEC28, DEC44, DEC94, plan/screens.md): «اقترح لقاءً» and its
// dialog. The place is exactly one of a suggested meeting point or a short «مكان آخر» text with
// DEC94 a's reminder under it; an empty list leaves the text only. The date and time are typed in
// Riyadh time, shown as such, and sent as UTC (riyadhToUtc); the server checks 30 minutes to 30
// days by its clock. An optional note, and DEC94 k's safety line. The form is method="post" with
// a SubmitButton (task 4.0), and its opening button waits for React.
//  - One Idempotency-Key per proposal, kept for every retry of the same input (DEC94 i).
//  - replacesId: «اقترح موعداً آخر» (BR34, DEC94 d): the new proposal cancels the old one.
import { useId, useRef, useState, type SubmitEvent } from "react";
import { parseMeetupNote, parsePlaceText, riyadhToUtc } from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { api, type ApiFailure } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { MeetingPointRef } from "../../lib/catalog";
import type { Meetup } from "../../lib/meetups/meetups";
import { routes } from "../../lib/routes";
import { Button } from "../ui/Button";
import { Select, TextField } from "../ui/Field";
import { SubmitButton } from "../ui/SubmitButton";
import { TextArea } from "../ui/TextArea";
import dialogStyles from "../ui/Dialog.module.css";
import fieldStyles from "../ui/Field.module.css";
import styles from "./offers.module.css";

export interface MeetupDialogProps {
  conversationId: string;
  points: readonly MeetingPointRef[];
  /** The reason text when a proposal cannot be sent now, else null. */
  disabledReason: string | null;
  /** BR34: the meetup this proposal replaces («اقترح موعداً آخر»). */
  replacesId?: string;
  onSent?: (meetup: Meetup) => void;
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}

type Field = "point" | "place" | "time" | "note";

export function meetupProblem(failure: ApiFailure): string {
  switch (failure.code) {
    case "STATE_CONFLICT":
      return t("meetups.error.conflict");
    case "CONTEXT_CLOSED":
      return t("meetups.error.closed");
    case "LIMIT_REACHED":
      return t("meetups.error.limit");
    case "FORBIDDEN":
      return t("meetups.error.party");
    case "NOT_FOUND":
      return t("meetups.error.unavailable");
    case "RATE_LIMITED":
      return failure.retryAfter === null
        ? t("meetups.error.failed")
        : t("meetups.error.rateLimited", { wait: formatWait(failure.retryAfter) });
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("meetups.error.account");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("meetups.error.restricted");
    default:
      return t("meetups.error.failed");
  }
}

function placeError(code: string): string {
  if (code === "too_big") return t("meetups.field.placeTooBig");
  if (code === "invalid_format") return t("meetups.field.placeInvalid");
  return t("meetups.field.placeRequired");
}

export function MeetupDialog({
  conversationId,
  points,
  disabledReason,
  replacesId,
  onSent,
  preview = false,
}: MeetupDialogProps) {
  const hydrated = useHydrated();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pending = useRef<{ key: string; body: string } | null>(null);
  const [kind, setKind] = useState<"point" | "other">(points.length > 0 ? "point" : "other");
  const [point, setPoint] = useState("");
  const [place, setPlace] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // Unique on the page: several dialogs may show (a reschedule per card, the /dev/ui gallery).
  const id = useId();

  if (disabledReason !== null) {
    return (
      <Button variant="secondary" disabledReason={disabledReason}>
        {t("meetups.propose.button")}
      </Button>
    );
  }

  function close() {
    dialogRef.current?.close();
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (preview || sending) return;
    const found: Partial<Record<Field, string>> = {};
    const body: Record<string, string> = { timezone: "Asia/Riyadh" };
    if (kind === "point") {
      if (point === "") found.point = t("meetups.field.pointRequired");
      else body.location_id = point;
    } else {
      const parsed = parsePlaceText(place);
      if (parsed.ok) body.place_text = parsed.value ?? "";
      else found.place = placeError(parsed.error);
    }
    const at = riyadhToUtc(date, time);
    if (at === null) found.time = t("meetups.field.timeInvalid");
    else body.scheduled_at = at.toISOString();
    const parsedNote = parseMeetupNote(note);
    if (!parsedNote.ok) {
      found.note =
        parsedNote.error === "too_big"
          ? t("meetups.field.noteTooBig")
          : t("meetups.field.noteInvalid");
    } else if (parsedNote.value !== null) {
      body.note = parsedNote.value;
    }
    if (replacesId !== undefined) body.replaces_id = replacesId;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setProblem(null);

    const serialized = JSON.stringify(body);
    if (pending.current === null || pending.current.body !== serialized) {
      pending.current = { key: crypto.randomUUID(), body: serialized };
    }
    setSending(true);
    const result = await api.request<Meetup>(routes.api.conversationMeetups(conversationId), {
      method: "POST",
      body,
      idempotencyKey: pending.current.key,
    });
    setSending(false);
    if (!result.ok) {
      const fieldError = result.fieldErrors[0];
      if (result.code === "VALIDATION_FAILED" && fieldError !== undefined) {
        if (fieldError.field === "scheduled_at") {
          setErrors({
            time:
              fieldError.code === "too_soon" || fieldError.code === "too_late"
                ? t(`meetups.field.${fieldError.code}`)
                : t("meetups.field.timeInvalid"),
          });
          return;
        }
        if (fieldError.field === "location_id") {
          setErrors({ point: t("meetups.error.point") });
          return;
        }
        if (fieldError.field === "place_text") {
          setErrors({ place: placeError(fieldError.code) });
          return;
        }
      }
      setProblem(meetupProblem(result));
      return;
    }
    pending.current = null;
    setPlace("");
    setNote("");
    close();
    onSent?.(result.data);
  }

  const label =
    replacesId === undefined ? t("meetups.propose.button") : t("meetups.propose.reschedule");
  return (
    <>
      <Button
        variant="secondary"
        aria-haspopup="dialog"
        // Opening the dialog needs JavaScript: it waits for React (task 4.0).
        preparing={!hydrated}
        disabled={preview}
        onClick={() => dialogRef.current?.showModal()}
      >
        {label}
      </Button>
      <dialog
        ref={dialogRef}
        className={dialogStyles.dialog}
        aria-labelledby={`meetup-title-${id}`}
        // The native dialog returns focus to the button that opened it.
        onClose={() => {
          setProblem(null);
        }}
      >
        <h2 id={`meetup-title-${id}`} className={dialogStyles.title}>
          {replacesId === undefined
            ? t("meetups.propose.title")
            : t("meetups.propose.rescheduleTitle")}
        </h2>
        <form method="post" className={styles.dialogForm} onSubmit={(event) => void submit(event)}>
          {replacesId !== undefined && (
            <p className={styles.muted}>{t("meetups.propose.rescheduleNote")}</p>
          )}
          <p className={styles.notice}>{t("meetups.safety.dialog")}</p>
          <fieldset className={fieldStyles.fieldset}>
            <legend className={fieldStyles.legend}>{t("meetups.propose.placeLegend")}</legend>
            {points.length === 0 ? (
              <p className={fieldStyles.hint}>{t("meetups.propose.noPoints")}</p>
            ) : (
              (["point", "other"] as const).map((value) => (
                <div key={value} className={fieldStyles.choice}>
                  <input
                    id={`meetup-kind-${value}-${id}`}
                    type="radio"
                    name={`meetup-kind-${id}`}
                    value={value}
                    checked={kind === value}
                    onChange={() => {
                      setKind(value);
                    }}
                  />
                  <label htmlFor={`meetup-kind-${value}-${id}`}>
                    {value === "point"
                      ? t("meetups.propose.placePoint")
                      : t("meetups.propose.placeOther")}
                  </label>
                </div>
              ))
            )}
            {kind === "point" ? (
              <Select
                id={`meetup-point-${id}`}
                name="location_id"
                label={t("meetups.propose.pointLabel")}
                placeholder={t("meetups.propose.pointPlaceholder")}
                options={points.map((entry) => ({
                  value: entry.id,
                  label: `${t(`meetups.propose.${entry.kind}`)}: ${entry.label_ar}`,
                }))}
                value={point}
                error={errors.point}
                onChange={(event) => {
                  setPoint(event.target.value);
                }}
              />
            ) : (
              <TextField
                id={`meetup-place-${id}`}
                name="place_text"
                label={t("meetups.propose.placeTextLabel")}
                hint={t("meetups.safety.placeText")}
                maxChars={120}
                value={place}
                error={errors.place}
                onChange={(event) => {
                  setPlace(event.target.value);
                }}
              />
            )}
          </fieldset>
          <TextField
            id={`meetup-date-${id}`}
            name="date"
            type="date"
            label={t("meetups.propose.dateLabel")}
            hint={t("meetups.propose.timeHint")}
            value={date}
            error={errors.time}
            onChange={(event) => {
              setDate(event.target.value);
            }}
          />
          <TextField
            id={`meetup-time-${id}`}
            name="time"
            type="time"
            label={t("meetups.propose.timeLabel")}
            hint={t("meetups.card.timezone")}
            value={time}
            onChange={(event) => {
              setTime(event.target.value);
            }}
          />
          <TextArea
            id={`meetup-note-${id}`}
            name="note"
            label={t("meetups.propose.noteLabel")}
            hint={t("meetups.propose.noteHint")}
            maxChars={500}
            rows={2}
            optional
            value={note}
            error={errors.note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
          {problem !== null && (
            <p className={styles.problem} role="alert">
              {problem}
            </p>
          )}
          <div className={dialogStyles.actions}>
            <SubmitButton variant="primary" loading={sending}>
              {t("meetups.propose.submit")}
            </SubmitButton>
            <Button type="button" variant="ghost" onClick={close}>
              {t("meetups.propose.close")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
