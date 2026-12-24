"use client";
// Task 7.2 (FR43, UC15, DEC110): the report dialog, shared by every target type. The caller draws
// the trigger (a button, or an item of a ⋮ menu) and opens it; nothing is sent before «أرسل البلاغ»
// (FR43). The dialog is rendered in document.body (a portal), so a closed ⋮ menu (<details>)
// never hides it.
//  - The reasons of the target type only (DEC110 n, REPORT_REASONS_BY_TARGET), each with its short
//    explanation (DEC110 m), as radio cards; «اكتب ما حدث» is optional, required from 10 code points
//    with «سبب آخر».
//  - One Idempotency-Key per dialog until a report is saved: a retry after a lost answer returns
//    the same report (API073, 200).
//  - After the answer the same dialog says «وصل بلاغك» (or, for the same target within 24 hours,
//    that the earlier report is being followed, DEC110 b), with «بلاغاتي». For a member, a
//    conversation or a message, when the server says so (can_block, DEC110 l), a secondary
//    «احظر هذا العضو أيضاً» opens the usual block confirmation (API062).
//  - Each refusal is explained: a field (the reason or the details), the daily limit with its
//    wait (RL10), a target no longer available (404), the account (403), anything else with a retry.
import { createPortal } from "react-dom";
import { useId, useRef, useState, type SubmitEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  parseReportDetails,
  REPORT_DETAILS_MAX,
  REPORT_REASONS_BY_TARGET,
  type enums,
} from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { api, type ApiFailure } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import { cx } from "../../lib/cx";
import type { ReportReceipt } from "../../lib/reports/reports";
import { routes } from "../../lib/routes";
import { blockProblem } from "../conversations/BlockControl";
import { BlockDialog } from "../conversations/BlockDialog";
import { Alert } from "../ui/Alert";
import { Button, LinkButton } from "../ui/Button";
import { ChoiceCards } from "../ui/ChoiceCards";
import dialogStyles from "../ui/Dialog.module.css";
import { SubmitButton } from "../ui/SubmitButton";
import { TextArea } from "../ui/TextArea";
import styles from "./reports.module.css";

type TargetType = enums.ReportTargetType;
type Reason = enums.ReportReason;

export interface ReportFormErrors {
  reason?: string;
  details?: string;
}

/** What the dialog shows: the form, or the confirmation after the answer. */
export type ReportView =
  { kind: "form" } | { kind: "done"; duplicate: boolean; canBlock: boolean; blocked: boolean };

function detailsError(code: string): string {
  switch (code) {
    case "required":
      return t("reports.error.detailsRequired");
    case "too_small":
      return t("reports.error.detailsShort");
    case "too_big":
      return t("reports.error.detailsLong");
    default:
      return t("reports.error.detailsFormat");
  }
}

/** A refused API073, in words (field errors go next to their field). */
export function reportProblem(failure: ApiFailure): string {
  switch (failure.code) {
    case "RATE_LIMITED":
      return failure.retryAfter === null
        ? t("reports.error.failed")
        : t("reports.error.rateLimited", { wait: formatWait(failure.retryAfter) });
    case "NOT_FOUND":
      return t("reports.error.notFound");
    case "SELF_ACTION":
      return t("reports.error.self");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("reports.error.restricted");
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("reports.error.account");
    default:
      return t("reports.error.failed");
  }
}

interface ReportPanelProps {
  targetType: TargetType;
  idPrefix: string;
  view: ReportView;
  reason: Reason | "";
  details: string;
  errors: ReportFormErrors;
  problem: string | null;
  sending: boolean;
  blockBusy?: boolean;
  blockError?: string | null;
  onReason?: (reason: Reason) => void;
  onDetails?: (details: string) => void;
  onSubmit?: (event: SubmitEvent<HTMLFormElement>) => void;
  onClose?: () => void;
  onBlock?: () => void;
}

/** The dialog's content: the form or the confirmation. The /dev/ui gallery shows it alone. */
export function ReportPanel({
  targetType,
  idPrefix,
  view,
  reason,
  details,
  errors,
  problem,
  sending,
  blockBusy = false,
  blockError = null,
  onReason,
  onDetails,
  onSubmit,
  onClose,
  onBlock,
}: ReportPanelProps) {
  // Owner review of 7.2 (item 2): the content scrolls, the footer with the actions stays shown.
  if (view.kind === "done") {
    return (
      <div className={styles.sheet} data-report-done={view.duplicate ? "duplicate" : "new"}>
        <div className={styles.scroll}>
          <Alert variant="success" title={t("reports.done.title")} live>
            <p>{view.duplicate ? t("reports.done.duplicate") : t("reports.done.body")}</p>
          </Alert>
          {view.canBlock && !view.blocked && (
            <p>
              {/* Owner review of 7.2 (item 5): a plain secondary action, not a question. */}
              <Button
                variant="secondary"
                size="sm"
                aria-haspopup="dialog"
                loading={blockBusy}
                loadingLabel={t("blocks.block.submitting")}
                onClick={onBlock}
              >
                {t("reports.done.block")}
              </Button>
            </p>
          )}
          {view.blocked && <p className={styles.muted}>{t("reports.done.blocked")}</p>}
          {blockError !== null && (
            <p className={styles.problem} role="alert">
              {blockError}
            </p>
          )}
        </div>
        <div className={styles.foot}>
          <div className={dialogStyles.actions}>
            <LinkButton href={routes.account.reports} variant="secondary">
              {t("reports.done.mine")}
            </LinkButton>
            <Button variant="ghost" onClick={onClose}>
              {t("reports.dialog.close")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const options = REPORT_REASONS_BY_TARGET[targetType].map((value) => ({
    value,
    label: t(`reports.reason.${value}.label`),
    hint: t(`reports.reason.${value}.hint`),
  }));
  // Owner review of 7.2 (item 3): a field error is repeated by the footer, where the press was.
  const fieldError = errors.reason ?? errors.details;
  return (
    <form className={styles.sheet} method="post" noValidate onSubmit={onSubmit}>
      <div className={styles.scroll}>
        <p className={styles.privacy}>{t("reports.dialog.privacy")}</p>
        <ChoiceCards
          name={`${idPrefix}-reason`}
          legend={t("reports.dialog.reasonLegend")}
          options={options}
          value={reason}
          onChange={(value) => onReason?.(value as Reason)}
          error={errors.reason}
          compact
        />
        <TextArea
          id={`${idPrefix}-details`}
          label={t("reports.dialog.details")}
          hint={
            reason === "other"
              ? t("reports.dialog.detailsRequired")
              : t("reports.dialog.detailsOptional")
          }
          maxChars={REPORT_DETAILS_MAX}
          rows={3}
          optional={reason !== "other"}
          value={details}
          onChange={(event) => onDetails?.(event.target.value)}
          error={errors.details}
        />
      </div>
      <div className={styles.foot}>
        {fieldError !== undefined && (
          <p className={styles.footError} role="alert" data-report-foot-error="">
            {fieldError}
          </p>
        )}
        {problem !== null && (
          <Alert variant="danger" title={t("reports.error.title")} live>
            <p>{problem}</p>
          </Alert>
        )}
        <div className={dialogStyles.actions}>
          <SubmitButton
            variant="primary"
            loading={sending}
            loadingLabel={t("reports.dialog.submitting")}
          >
            {t("reports.dialog.submit")}
          </SubmitButton>
          <Button variant="ghost" onClick={onClose}>
            {t("reports.dialog.cancel")}
          </Button>
        </div>
      </div>
    </form>
  );
}

export interface ReportDialogProps {
  targetType: TargetType;
  targetId: string;
  /** DEC110 l: the member «احظر هذا العضو أيضاً» blocks (member, conversation, message); null: none. */
  blockUserId?: string | null;
  /** Draws the trigger: `open` shows the dialog, `ready` is false until React hydrates. */
  trigger: (open: () => void, ready: boolean) => ReactNode;
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}

export function ReportDialog({
  targetType,
  targetId,
  blockUserId = null,
  trigger,
  preview = false,
}: ReportDialogProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const idPrefix = `report-${useId().replace(/:/g, "")}`;
  const titleId = `${idPrefix}-title`;
  // A callback ref in state: the trigger opens the dialog without reading a ref during render.
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const blockRef = useRef<HTMLDialogElement>(null);
  const key = useRef<string | null>(null);
  const [view, setView] = useState<ReportView>({ kind: "form" });
  const [reason, setReason] = useState<Reason | "">("");
  const [details, setDetails] = useState("");
  const [errors, setErrors] = useState<ReportFormErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);

  function reset(): void {
    setView({ kind: "form" });
    setReason("");
    setDetails("");
    setErrors({});
    setProblem(null);
    setBlockError(null);
    key.current = null;
  }

  // Owner review of 7.2 (item 3): a refused field is scrolled to and focused, after React shows
  // its error (the next frame): the reasons' group from its legend, or the details box.
  function showField(field: "reason" | "details"): void {
    requestAnimationFrame(() => {
      const first = REPORT_REASONS_BY_TARGET[targetType][0] ?? "other";
      const target = document.getElementById(
        field === "reason" ? `${idPrefix}-reason-${first}` : `${idPrefix}-details`,
      );
      if (!(target instanceof HTMLElement)) return;
      (target.closest("fieldset") ?? target).scrollIntoView({ block: "start" });
      target.focus({ preventScroll: true });
    });
  }

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (sending) return;
    setProblem(null);
    if (reason === "") {
      setErrors({ reason: t("reports.error.reasonRequired") });
      showField("reason");
      return;
    }
    const parsed = parseReportDetails(details, reason);
    if (!parsed.ok) {
      setErrors({ details: detailsError(parsed.error) });
      showField("details");
      return;
    }
    setErrors({});
    if (preview) return;
    key.current ??= crypto.randomUUID();
    setSending(true);
    const result = await api.request<ReportReceipt>(routes.api.reports, {
      method: "POST",
      body: { target_type: targetType, target_id: targetId, reason, details: parsed.value },
      idempotencyKey: key.current,
    });
    setSending(false);
    if (!result.ok) {
      const field = result.fieldErrors[0];
      if (result.code === "VALIDATION_FAILED" && field?.field === "reason") {
        setErrors({ reason: t("reports.error.reasonNotAllowed") });
        showField("reason");
      } else if (result.code === "VALIDATION_FAILED" && field?.field === "details") {
        setErrors({ details: detailsError(field.code) });
        showField("details");
      } else {
        setProblem(reportProblem(result));
      }
      return;
    }
    key.current = null;
    setView({
      kind: "done",
      duplicate: result.data.duplicate,
      canBlock: blockUserId !== null && result.data.can_block,
      blocked: false,
    });
  }

  async function block(): Promise<void> {
    if (preview || blockBusy || blockUserId === null) return;
    setBlockBusy(true);
    setBlockError(null);
    const result = await api.request(routes.api.block(blockUserId), { method: "PUT" });
    setBlockBusy(false);
    if (!result.ok) {
      setBlockError(blockProblem(result));
      return;
    }
    setView((current) => (current.kind === "done" ? { ...current, blocked: true } : current));
    router.refresh();
  }

  function close(): void {
    dialog?.close();
  }

  return (
    <>
      {trigger(() => dialog?.showModal(), hydrated && dialog !== null)}
      {hydrated &&
        createPortal(
          <>
            <dialog
              ref={setDialog}
              className={cx(dialogStyles.dialog, styles.dialog)}
              aria-labelledby={titleId}
              data-report-dialog={targetType}
              onClose={() => {
                // A confirmed report starts a fresh dialog; an unsent one keeps its choice.
                if (view.kind === "done") reset();
                else {
                  setErrors({});
                  setProblem(null);
                }
              }}
            >
              <h2 id={titleId} className={cx(dialogStyles.title, styles.head)}>
                {t(`reports.dialog.title.${targetType}`)}
              </h2>
              <ReportPanel
                targetType={targetType}
                idPrefix={idPrefix}
                view={view}
                reason={reason}
                details={details}
                errors={errors}
                problem={problem}
                sending={sending}
                blockBusy={blockBusy}
                blockError={blockError}
                onReason={(value) => {
                  setReason(value);
                  setErrors((current) => ({ ...current, reason: undefined }));
                }}
                onDetails={setDetails}
                onSubmit={(event) => void submit(event)}
                onClose={close}
                onBlock={() => blockRef.current?.showModal()}
              />
            </dialog>
            {blockUserId !== null && (
              <BlockDialog dialogRef={blockRef} busy={blockBusy} onConfirm={() => void block()} />
            )}
          </>,
          document.body,
        )}
    </>
  );
}
