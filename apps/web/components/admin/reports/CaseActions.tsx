"use client";
// /admin/reports/{id} (task 7.3, DEC112 c, d, e, h and y, DEC113): what the reviewer does in an
// open case.
//  - Assignment (API085, DEC112 e): «خذ القضية» for whoever is not its reviewer yet; «أسند…» for the
//    owner, to an allowed reviewer (app.admin_report_reviewers). Opening and deciding never need it.
//  - The decision (API086): the allowed decisions only (decisionOptions: hide_content by type, ban
//    for the owner role), a suspension that does not extend the current one, or any restriction
//    of a banned account, shown disabled with its reason (DEC113); the reason the member is told,
//    starting with the reporter's (DEC112 h); the reviewer's reason (1-2000, never sent to the
//    member); one line of effect per decision; a ban asks for an explicit confirmation.
//  - Layout: a side panel from 80rem (1440); below it a fixed «اتخذ قراراً» bar opens the same
//    form in a dialog (portaled to body) whose footer stays shown.
//  - Answers: REAUTH_REQUIRED shows the password step, then the decision runs again by itself;
//    ADMIN_SESSION_EXPIRED reloads (the gate); STATE_CONFLICT says the case changed and reloads it;
//    a field error goes next to its field and is repeated in the footer.
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type SubmitEvent } from "react";
import { createPortal } from "react-dom";
import {
  ADMIN_REASON_MAX,
  BULK_CLOSE_TARGETS,
  decisionOptions,
  defaultNoticeReason,
  isOpenReportStatus,
  noticeReasonsFor,
  parseAdminReason,
  type enums,
} from "@souq/domain";
import { formatDateTime, t } from "@souq/i18n";
import type { AdminReportDetail, AdminReviewer } from "../../../lib/admin/reports";
import { api, type ApiFailure } from "../../../lib/client/api";
import { useHydrated } from "../../../lib/client/use-hydrated";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";
import { ReauthForm } from "../../account/ReauthForm";
import { FailureAlert } from "../../auth/messages";
import reportStyles from "../../reports/reports.module.css";
import { Alert } from "../../ui/Alert";
import { Button } from "../../ui/Button";
import { ChoiceCards } from "../../ui/ChoiceCards";
import { Dialog } from "../../ui/Dialog";
import dialogStyles from "../../ui/Dialog.module.css";
import { Checkbox, Select } from "../../ui/Field";
import { SubmitButton } from "../../ui/SubmitButton";
import { TextArea } from "../../ui/TextArea";
import styles from "./reports.module.css";

type Decision = enums.ReportDecision;
type Reason = enums.ReportReason;
type Action = () => Promise<void>;

const WIDE = "(min-width: 80rem)";

function subscribeWide(change: () => void): () => void {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", change);
  return () => {
    query.removeEventListener("change", change);
  };
}

/** 1440: the side panel; before hydration and below 80rem: the bar and the dialog. */
function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

function reasonError(code: string): string {
  return code === "too_long" ? t("admin.reasonTooLong") : t("admin.reasonRequired");
}

export interface CaseAssignProps {
  detail: AdminReportDetail;
  viewerId: string;
  owner: boolean;
  reviewers: AdminReviewer[];
  /** The /dev/ui gallery and the review shots: no request. */
  preview?: boolean;
}

/** The case head's assignment, with its own feedback. */
export function CaseAssign({
  detail,
  viewerId,
  owner,
  reviewers,
  preview = false,
}: CaseAssignProps) {
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState<{ text: string | null; failure: ApiFailure } | null>(null);
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== "" || problem !== null) feedback.current?.focus();
  }, [status, problem]);

  if (!isOpenReportStatus(detail.status) && status === "") return null;
  return (
    <>
      <div ref={feedback} tabIndex={-1} className={styles.feedback}>
        {status !== "" && (
          <Alert variant="success" title={t("ui.alert.success")} live>
            {status}
          </Alert>
        )}
        {problem !== null &&
          (problem.text === null ? (
            <FailureAlert title={t("admin.case.assignError")} failure={problem.failure} />
          ) : (
            <Alert variant="danger" title={t("admin.case.assignError")} live>
              {problem.text}
            </Alert>
          ))}
      </div>
      {isOpenReportStatus(detail.status) && (
        <AssignControls
          detail={detail}
          viewerId={viewerId}
          owner={owner}
          reviewers={reviewers}
          preview={preview}
          onDone={(self) => {
            setProblem(null);
            setStatus(self ? t("admin.case.takeDone") : t("admin.case.assignDone"));
            router.refresh();
          }}
          onFailure={(failure) => {
            setStatus("");
            if (failure.code === "ADMIN_SESSION_EXPIRED") {
              router.refresh();
              return;
            }
            if (failure.code === "STATE_CONFLICT") router.refresh();
            setProblem({ text: assignProblem(failure), failure });
          }}
        />
      )}
    </>
  );
}

export interface CaseDecisionProps {
  detail: AdminReportDetail;
  owner: boolean;
  /** ISO time the page was read (DEC113's hint; the server decides). */
  now: string;
  siteKey: string;
  /** The /dev/ui gallery and the review shots: no request. */
  preview?: boolean;
}

/** The decision: the side panel from 80rem, else the fixed bar and the dialog. */
export function CaseDecision({ detail, owner, now, siteKey, preview = false }: CaseDecisionProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const wide = useWide();
  const [done, setDone] = useState(false);
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const open = isOpenReportStatus(detail.status);

  useEffect(() => {
    if (done) feedback.current?.focus();
  }, [done]);

  const form = open ? (
    <DecisionForm
      detail={detail}
      owner={owner}
      now={now}
      siteKey={siteKey}
      preview={preview}
      inDialog={!wide}
      onDone={() => {
        setDone(true);
        dialog?.close();
        router.refresh();
      }}
      onCancel={() => dialog?.close()}
    />
  ) : null;

  return (
    <>
      <div ref={feedback} tabIndex={-1} className={styles.feedback}>
        {done && (
          <Alert variant="success" title={t("ui.alert.success")} live>
            {t("admin.decision.done")}
          </Alert>
        )}
      </div>
      {open && wide && (
        <section className={styles.panel} aria-labelledby="decision-panel" data-decision-panel="">
          <h2 id="decision-panel">{t("admin.case.decide")}</h2>
          {form}
        </section>
      )}
      {open && !wide && (
        <div className={styles.decideBar}>
          <Button
            variant="primary"
            fullWidth
            preparing={!hydrated || dialog === null}
            aria-haspopup="dialog"
            onClick={() => dialog?.showModal()}
            data-decide-open=""
          >
            {t("admin.case.decide")}
          </Button>
        </div>
      )}
      {open &&
        !wide &&
        hydrated &&
        createPortal(
          <dialog
            ref={setDialog}
            className={cx(dialogStyles.dialog, reportStyles.dialog)}
            aria-labelledby="decision-title"
            data-decision-dialog=""
          >
            <h2 id="decision-title" className={cx(dialogStyles.title, reportStyles.head)}>
              {t("admin.decision.title")}
            </h2>
            {form}
          </dialog>,
          document.body,
        )}
    </>
  );
}

function assignProblem(failure: ApiFailure): string | null {
  switch (failure.code) {
    case "VALIDATION_FAILED":
      return t("admin.case.notEligible");
    case "STATE_CONFLICT":
      return t("admin.case.changed");
    case "FORBIDDEN":
      return t("admin.decision.forbidden");
    case "NOT_FOUND":
      return t("admin.case.notFoundBody");
    case "RATE_LIMITED":
      return t("admin.decision.rateLimited");
    default:
      return null;
  }
}

interface AssignProps {
  detail: AdminReportDetail;
  viewerId: string;
  owner: boolean;
  reviewers: AdminReviewer[];
  preview: boolean;
  onDone: (self: boolean) => void;
  onFailure: (failure: ApiFailure) => void;
}

function AssignControls({
  detail,
  viewerId,
  owner,
  reviewers,
  preview,
  onDone,
  onFailure,
}: AssignProps) {
  const [busy, setBusy] = useState(false);
  const selectId = `assign-${useId().replace(/:/g, "")}`;
  const others = reviewers.filter((item) => item.user_id !== detail.assigned_to);

  async function assign(reviewer: string): Promise<void> {
    if (busy || preview) return;
    setBusy(true);
    const result = await api.request(routes.api.adminReportAssign(detail.id), {
      body: { reviewer_id: reviewer, expected_version: detail.version },
    });
    setBusy(false);
    if (result.ok) onDone(reviewer === viewerId);
    else onFailure(result);
  }

  const mine = detail.assigned_to === viewerId;
  if (mine && !owner) return null;
  return (
    <div className={styles.assign}>
      {!mine && (
        <Button
          variant="secondary"
          size="sm"
          loading={busy}
          loadingLabel={t("admin.case.taking")}
          onClick={() => void assign(viewerId)}
          data-assign-take=""
        >
          {t("admin.case.take")}
        </Button>
      )}
      {owner && (
        <Dialog
          triggerLabel={t("admin.case.assign")}
          triggerVariant="ghost"
          triggerSize="sm"
          title={t("admin.case.assignTitle")}
          closeLabel={t("admin.case.assignCancel")}
          actions={
            others.length === 0 ? undefined : (
              <Button
                variant="primary"
                loading={busy}
                loadingLabel={t("admin.case.assigning")}
                onClick={(event) => {
                  const field = document.getElementById(selectId);
                  const value = field instanceof HTMLSelectElement ? field.value : "";
                  if (value === "") {
                    field?.focus();
                    return;
                  }
                  event.currentTarget.closest("dialog")?.close();
                  void assign(value);
                }}
              >
                {t("admin.case.assignSubmit")}
              </Button>
            )
          }
        >
          {others.length === 0 ? (
            <p>{t("admin.case.assignNone")}</p>
          ) : (
            <Select
              id={selectId}
              label={t("admin.case.assignLegend")}
              placeholder={t("admin.case.assignLegend")}
              options={others.map((item) => ({
                value: item.user_id,
                label: `${item.display_name} (${t(`admin.roles.${item.role}`)})`,
              }))}
            />
          )}
        </Dialog>
      )}
    </div>
  );
}

interface DecisionFormProps {
  detail: AdminReportDetail;
  owner: boolean;
  now: string;
  siteKey: string;
  preview: boolean;
  inDialog: boolean;
  /** Optional: a server page (the /dev/ui gallery) cannot pass a function to this client form. */
  onDone?: () => void;
  onCancel?: () => void;
}

interface FormErrors {
  decision?: string;
  notice?: string;
  reason?: string;
  confirm?: string;
}

/** The decision form; the /dev/ui gallery and the side panel show it alone. */
export function DecisionForm({
  detail,
  owner,
  now,
  siteKey,
  preview,
  inDialog,
  onDone,
  onCancel,
}: DecisionFormProps) {
  const router = useRouter();
  const prefix = `decision-${useId().replace(/:/g, "")}`;
  const [decision, setDecision] = useState<Decision | "">("");
  const [notice, setNotice] = useState<Reason>(
    defaultNoticeReason(detail.target_type, detail.reason),
  );
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState<{ text: string | null; failure: ApiFailure } | null>(null);
  const [sending, setSending] = useState(false);
  const [reauth, setReauth] = useState<Action | null>(null);

  const account = detail.account;
  const options = decisionOptions({
    targetType: detail.target_type,
    owner,
    account: account.state,
    suspendedUntil: account.suspended_until === null ? null : new Date(account.suspended_until),
    memberDeleted: detail.target_user_id !== null && account.deletion_requested,
    now: new Date(now),
  });
  const choices = options.map((option) => ({
    value: option.decision,
    label: t(`admin.decision.options.${option.decision}`),
    hint: t(`admin.decision.effect.${option.decision}`),
    ...(option.blocked === null
      ? {}
      : { disabledReason: t(`admin.decision.blocked.${option.blocked}`) }),
  }));
  const others = detail.open_on_target - 1;
  const closesOthers = BULK_CLOSE_TARGETS.includes(detail.target_type) && others > 0;

  function focusField(id: string): void {
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (!(target instanceof HTMLElement)) return;
      (target.closest("fieldset") ?? target).scrollIntoView({ block: "start" });
      target.focus({ preventScroll: true });
    });
  }

  async function send(body: Record<string, unknown>): Promise<void> {
    setSending(true);
    const result = await api.request(routes.api.adminReportDecision(detail.id), { body });
    setSending(false);
    if (result.ok) {
      setReason("");
      setDecision("");
      setConfirmed(false);
      onDone?.();
      return;
    }
    if (result.code === "REAUTH_REQUIRED") {
      setReauth(() => () => send(body));
      return;
    }
    if (result.code === "ADMIN_SESSION_EXPIRED") {
      router.refresh();
      return;
    }
    const field = result.fieldErrors[0];
    if (result.code === "VALIDATION_FAILED" && field?.field === "reason") {
      setErrors({ reason: reasonError(field.code) });
      focusField(`${prefix}-reason`);
      return;
    }
    if (result.code === "VALIDATION_FAILED" && field?.field === "notice_reason") {
      setErrors({ notice: t("admin.decision.noticeNotAllowed") });
      focusField(`${prefix}-notice`);
      return;
    }
    if (result.code === "STATE_CONFLICT") router.refresh();
    setProblem({ text: decisionProblem(result), failure: result });
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (sending) return;
    setProblem(null);
    if (decision === "") {
      setErrors({ decision: t("admin.decision.decisionRequired") });
      focusField(`${prefix}-choice-${options[0]?.decision ?? "dismiss"}`);
      return;
    }
    const parsed = parseAdminReason(reason);
    if (!parsed.ok) {
      setErrors({ reason: reasonError(parsed.error) });
      focusField(`${prefix}-reason`);
      return;
    }
    if (decision === "ban" && !confirmed) {
      setErrors({ confirm: t("admin.decision.banConfirmRequired") });
      focusField(`${prefix}-confirm`);
      return;
    }
    setErrors({});
    if (preview) return;
    void send({
      decision,
      reason: parsed.value,
      notice_reason: decision === "dismiss" ? null : notice,
      expected_version: detail.version,
    });
  }

  if (reauth !== null) {
    return (
      <div className={cx(styles.decisionForm, inDialog && reportStyles.sheet)}>
        <div className={cx(styles.decisionFields, inDialog && reportStyles.scroll)}>
          <p className={styles.muted}>{t("admin.reauth.needed")}</p>
          <ReauthForm
            siteKey={siteKey}
            expired
            onDone={() => {
              const retry = reauth;
              setReauth(null);
              void retry();
            }}
          />
        </div>
      </div>
    );
  }

  const footError = errors.decision ?? errors.notice ?? errors.reason ?? errors.confirm;
  return (
    <form
      className={cx(styles.decisionForm, inDialog && reportStyles.sheet)}
      method="post"
      noValidate
      onSubmit={submit}
      data-decision-form=""
    >
      <div className={cx(styles.decisionFields, inDialog && reportStyles.scroll)}>
        {account.state === "suspended" && account.suspended_until !== null && (
          <p className={styles.accountLine} data-decision-current="suspended">
            {t("admin.decision.current.suspended", {
              date: formatDateTime(account.suspended_until),
            })}
          </p>
        )}
        {account.state === "banned" && (
          <p className={styles.accountLine} data-decision-current="banned">
            {t("admin.decision.current.banned")}
          </p>
        )}
        <ChoiceCards
          name={`${prefix}-choice`}
          legend={t("admin.decision.legend")}
          options={choices}
          value={decision}
          onChange={(value) => {
            setDecision(value as Decision);
            setErrors((current) => ({ ...current, decision: undefined, confirm: undefined }));
          }}
          error={errors.decision}
          compact
        />
        {closesOthers && (
          <p className={styles.note}>
            {t("admin.decision.closesOthers", { count: String(others) })}
          </p>
        )}
        {decision !== "" && decision !== "dismiss" && (
          <Select
            id={`${prefix}-notice`}
            label={t("admin.decision.notice")}
            hint={t("admin.decision.noticeHint")}
            placeholder={t("admin.decision.notice")}
            error={errors.notice}
            value={notice}
            onChange={(event) => {
              setNotice(event.target.value as Reason);
              setErrors((current) => ({ ...current, notice: undefined }));
            }}
            options={noticeReasonsFor(detail.target_type).map((value) => ({
              value,
              label: t(`reports.reason.${value}.label`),
            }))}
          />
        )}
        <TextArea
          id={`${prefix}-reason`}
          label={t("admin.decision.reason")}
          hint={t("admin.decision.reasonHint")}
          maxChars={ADMIN_REASON_MAX}
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          error={errors.reason}
        />
        {decision === "ban" && (
          <Checkbox
            id={`${prefix}-confirm`}
            label={t("admin.decision.banConfirm")}
            checked={confirmed}
            onChange={(event) => {
              setConfirmed(event.target.checked);
              setErrors((current) => ({ ...current, confirm: undefined }));
            }}
            error={errors.confirm}
          />
        )}
      </div>
      <div className={cx(styles.decisionFoot, inDialog && reportStyles.foot)}>
        {footError !== undefined && (
          <p className={reportStyles.footError} role="alert">
            {footError}
          </p>
        )}
        {problem !== null &&
          (problem.text === null ? (
            <FailureAlert title={t("admin.decision.error")} failure={problem.failure} />
          ) : (
            <Alert variant="danger" title={t("admin.decision.error")} live>
              <p>{problem.text}</p>
            </Alert>
          ))}
        <div className={dialogStyles.actions}>
          <SubmitButton
            variant={decision === "ban" ? "danger" : "primary"}
            loading={sending}
            loadingLabel={t("admin.decision.submitting")}
          >
            {decision === "ban" ? t("admin.decision.submitBan") : t("admin.decision.submit")}
          </SubmitButton>
          {inDialog && (
            <Button variant="ghost" onClick={onCancel}>
              {t("admin.decision.cancel")}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

function decisionProblem(failure: ApiFailure): string | null {
  switch (failure.code) {
    case "STATE_CONFLICT":
      return t("admin.decision.stateConflict");
    case "FORBIDDEN":
      return t("admin.decision.forbidden");
    case "NOT_FOUND":
      return t("admin.case.notFoundBody");
    case "VALIDATION_FAILED":
      return t("admin.decision.notAllowed");
    case "RATE_LIMITED":
      return t("admin.decision.rateLimited");
    default:
      return null;
  }
}
