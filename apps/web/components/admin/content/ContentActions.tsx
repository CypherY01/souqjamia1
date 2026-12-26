"use client";
// /admin/content/{type}/{id} (task 7.5, API090, API116, API117, DEC115 c to h and r): the one action
// the content allows now (contentAction): hide it, or show it again.
//  - Hiding: the reason its owner is told (its name only is sent), none chosen at the start, and
//    the staff's own reason, which never reaches the owner. A pending deal stays: the note says so
//    and links to the member's page (DEC115 r). Showing it again: the staff's own reason only.
//  - One's own content, a moderator's own open report, an owner deleted for good, or open cases
//    (hidden from its case, so the report closes and its reporter knows): the words and the case's
//    link instead of the form.
//  - STATE_CONFLICT says the content changed, reads the page again and keeps what was typed.
import { useRouter } from "next/navigation";
import { useId, useState, type SubmitEvent } from "react";
import {
  ADMIN_REASON_MAX,
  contentAction,
  noticeReasonsFor,
  parseAdminReason,
  type ContentAction,
  type enums,
} from "@souq/domain";
import { t } from "@souq/i18n";
import type { AdminContentDetail } from "../../../lib/admin/content";
import { api, type ApiFailure } from "../../../lib/client/api";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";
import { FailureAlert } from "../../auth/messages";
import reportStyles from "../../reports/reports.module.css";
import { Alert } from "../../ui/Alert";
import { Button, LinkButton } from "../../ui/Button";
import dialogStyles from "../../ui/Dialog.module.css";
import { Select } from "../../ui/Field";
import { SubmitButton } from "../../ui/SubmitButton";
import { TextArea } from "../../ui/TextArea";
import { ActionFrame, adminReasonError, focusField, ReauthStep } from "../ActionFrame";
import { PendingDealNote } from "../PendingDealNote";
import styles from "../reports/reports.module.css";
import contentStyles from "./content.module.css";

type Reason = enums.ReportReason;
type Retry = () => Promise<void>;

export interface ContentActionsProps {
  detail: AdminContentDetail;
  siteKey: string;
}

export function ContentActions({ detail, siteKey }: ContentActionsProps) {
  const { action, blocked } = contentAction({
    hidden: detail.hidden_at !== null,
    isSelf: detail.is_self,
    reporterBlocked: detail.reporter_blocked,
    ownerDeleted: detail.owner_deleted,
    openReports: detail.reports.length,
  });
  const label = t(`admin.contentAction.${action}`);
  // The frame stays while a block shows, so the last action's success message stays too.
  return (
    <>
      <ActionFrame
        open={blocked === null}
        label={label}
        dialogTitle={
          action === "hide"
            ? t("admin.contentAction.hideTitle")
            : t("admin.contentAction.unhideTitle")
        }
        doneText={t("admin.contentAction.done")}
      >
        {(controls) => (
          <ContentActionForm
            key={action}
            detail={detail}
            action={action}
            siteKey={siteKey}
            preview={false}
            {...controls}
          />
        )}
      </ActionFrame>
      {blocked !== null && (
        <section
          className={styles.panel}
          aria-labelledby="content-no-action"
          data-content-no-action={blocked}
        >
          <h2 id="content-no-action">{label}</h2>
          <p className={styles.note}>
            {t(`admin.contentAction.blocked.${blocked}`, {
              count: String(detail.reports.length),
            })}
          </p>
          {blocked === "open_reports" && detail.reports[0] !== undefined && (
            <div className={contentStyles.cases}>
              <LinkButton href={routes.admin.report(detail.reports[0].id)}>
                {t("admin.contentAction.openCase")}
              </LinkButton>
            </div>
          )}
        </section>
      )}
    </>
  );
}

interface FormErrors {
  notice?: string;
  reason?: string;
}

interface ContentActionFormProps extends ContentActionsProps {
  action: ContentAction;
  /** The /dev/ui gallery: no request. */
  preview: boolean;
  inDialog: boolean;
  onDone?: () => void;
  onCancel?: () => void;
}

/** The form alone; the /dev/ui gallery shows it in each state. */
export function ContentActionForm({
  detail,
  action,
  siteKey,
  preview,
  inDialog,
  onDone,
  onCancel,
}: ContentActionFormProps) {
  const router = useRouter();
  const prefix = `content-${useId().replace(/:/g, "")}`;
  const [notice, setNotice] = useState<Reason | "">("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState<{ text: string | null; failure: ApiFailure } | null>(null);
  const [sending, setSending] = useState(false);
  const [reauth, setReauth] = useState<Retry | null>(null);
  const hide = action === "hide";

  async function send(body: Record<string, unknown>): Promise<void> {
    setSending(true);
    const result = await api.request(routes.api.adminContentModeration(detail.type, detail.id), {
      body,
    });
    setSending(false);
    if (result.ok) {
      setNotice("");
      setReason("");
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
      setErrors({ reason: adminReasonError(field.code) });
      focusField(`${prefix}-reason`);
      return;
    }
    if (result.code === "VALIDATION_FAILED" && field?.field === "notice_reason") {
      setErrors({ notice: t("admin.contentAction.noticeRequired") });
      focusField(`${prefix}-notice`);
      return;
    }
    if (result.code === "STATE_CONFLICT") router.refresh();
    setProblem({ text: contentProblem(result), failure: result });
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (sending) return;
    setProblem(null);
    if (hide && notice === "") {
      setErrors({ notice: t("admin.contentAction.noticeRequired") });
      focusField(`${prefix}-notice`);
      return;
    }
    const parsed = parseAdminReason(reason);
    if (!parsed.ok) {
      setErrors({ reason: adminReasonError(parsed.error) });
      focusField(`${prefix}-reason`);
      return;
    }
    setErrors({});
    if (preview) return;
    void send({
      action,
      reason: parsed.value,
      ...(hide ? { notice_reason: notice } : {}),
      expected_version: detail.version,
    });
  }

  if (reauth !== null) {
    return (
      <ReauthStep
        siteKey={siteKey}
        inDialog={inDialog}
        onDone={() => {
          const retry = reauth;
          setReauth(null);
          void retry();
        }}
        onCancel={() => {
          setReauth(null);
        }}
      />
    );
  }

  const footError = errors.notice ?? errors.reason;
  return (
    <form
      className={cx(styles.decisionForm, inDialog && reportStyles.sheet)}
      method="post"
      noValidate
      onSubmit={submit}
      data-content-form={action}
    >
      <div className={cx(styles.decisionFields, inDialog && reportStyles.scroll)}>
        <p>
          {hide
            ? t(`admin.contentAction.effect.${detail.type}`)
            : t(`admin.contentAction.unhideEffect.${detail.type}`)}
        </p>
        {hide && detail.pending_deal && <PendingDealNote memberId={detail.owner_id} />}
        {hide && (
          <Select
            id={`${prefix}-notice`}
            label={t("admin.decision.notice")}
            hint={t("admin.contentAction.noticeHint")}
            placeholder={t("admin.contentAction.noticePlaceholder")}
            error={errors.notice}
            value={notice}
            onChange={(event) => {
              setNotice(event.target.value as Reason);
              setErrors((current) => ({ ...current, notice: undefined }));
            }}
            options={noticeReasonsFor(detail.type).map((value) => ({
              value,
              label: t(`reports.reason.${value}.label`),
            }))}
          />
        )}
        <TextArea
          id={`${prefix}-reason`}
          label={t("admin.accountAction.reason")}
          hint={t("admin.contentAction.reasonHint")}
          maxChars={ADMIN_REASON_MAX}
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          error={errors.reason}
        />
      </div>
      <div className={cx(styles.decisionFoot, inDialog && reportStyles.foot)}>
        {footError !== undefined && (
          <p className={reportStyles.footError} role="alert">
            {footError}
          </p>
        )}
        {problem !== null &&
          (problem.text === null ? (
            <FailureAlert title={t("admin.contentAction.error")} failure={problem.failure} />
          ) : (
            <Alert variant="danger" title={t("admin.contentAction.error")} live>
              <p>{problem.text}</p>
            </Alert>
          ))}
        <div className={dialogStyles.actions}>
          <SubmitButton loading={sending} loadingLabel={t("admin.decision.submitting")}>
            {t(`admin.contentAction.${action}`)}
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

function contentProblem(failure: ApiFailure): string | null {
  switch (failure.code) {
    case "STATE_CONFLICT":
      return t("admin.contentAction.stateConflict");
    case "FORBIDDEN":
      return t("admin.contentAction.forbidden");
    case "SELF_ACTION":
      return t("admin.contentAction.blocked.self");
    case "NOT_FOUND":
      return t("admin.content.notFoundBody");
    case "RATE_LIMITED":
      return t("admin.decision.rateLimited");
    default:
      return null;
  }
}
