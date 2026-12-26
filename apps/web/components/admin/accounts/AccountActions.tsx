"use client";
// /admin/accounts/{id} (task 7.4, FR78, API088, DEC53, DEC57, DEC113, DEC114): the action on a
// member's account.
//  - The choices are accountActionOptions(): the lifting of a running restriction first (DEC114
//    n), nothing chosen at the start; what does not extend, or restricts a banned account, is
//    shown disabled with its reason (DEC113).
//  - The member's reason (its name only is sent) for a warning, a suspension and a ban, none
//    chosen at the start; hidden for a lifting (DEC114 e). The staff's own reason is always
//    required and never reaches the member. A ban asks for an explicit confirmation.
//  - «إعادة ضبط الاسم» and «إزالة الصورة» (task 7.5, API118) are choices of the same form.
//  - STATE_CONFLICT says the account changed, reads the page again and keeps what was typed.
//  - Oneself, or a moderator with an open report on the member (DEC114 w and z): the reason in
//    words instead of the form.
import { useRouter } from "next/navigation";
import { useId, useState, type SubmitEvent } from "react";
import {
  ACCOUNT_CHOICE_INPUT,
  ADMIN_REASON_MAX,
  accountActionOptions,
  isLift,
  isProfileAction,
  noticeReasonsFor,
  parseAdminReason,
  type AccountChoice,
  type enums,
} from "@souq/domain";
import { formatDateTime, t } from "@souq/i18n";
import type { AdminAccountDetail } from "../../../lib/admin/accounts";
import { api, type ApiFailure } from "../../../lib/client/api";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";
import { FailureAlert } from "../../auth/messages";
import reportStyles from "../../reports/reports.module.css";
import { Alert } from "../../ui/Alert";
import { Button } from "../../ui/Button";
import { ChoiceCards } from "../../ui/ChoiceCards";
import dialogStyles from "../../ui/Dialog.module.css";
import { Checkbox, Select } from "../../ui/Field";
import { SubmitButton } from "../../ui/SubmitButton";
import { TextArea } from "../../ui/TextArea";
import { ActionFrame, adminReasonError, focusField, ReauthStep } from "../ActionFrame";
import styles from "../reports/reports.module.css";

type Reason = enums.ReportReason;
type Action = () => Promise<void>;

export interface AccountActionsProps {
  detail: AdminAccountDetail;
  owner: boolean;
  /** ISO time the page was read (DEC113's hint; the server decides). */
  now: string;
  siteKey: string;
}

export function AccountActions({ detail, owner, now, siteKey }: AccountActionsProps) {
  if (detail.is_self || detail.reporter_blocked) {
    return (
      <section
        className={styles.panel}
        aria-labelledby="account-no-action"
        data-account-no-action={detail.is_self ? "self" : "reporter"}
      >
        <h2 id="account-no-action">{t("admin.accountAction.open")}</h2>
        <p className={styles.note}>
          {detail.is_self ? t("admin.accountAction.self") : t("admin.accountAction.reporter")}
        </p>
      </section>
    );
  }
  return (
    <ActionFrame
      open
      label={t("admin.accountAction.open")}
      dialogTitle={t("admin.accountAction.title")}
      doneText={t("admin.accountAction.done")}
    >
      {(controls) => (
        <AccountActionForm
          detail={detail}
          owner={owner}
          now={now}
          siteKey={siteKey}
          preview={false}
          {...controls}
        />
      )}
    </ActionFrame>
  );
}

interface FormErrors {
  choice?: string;
  notice?: string;
  reason?: string;
  confirm?: string;
}

interface AccountActionFormProps extends AccountActionsProps {
  /** The /dev/ui gallery: no request. */
  preview: boolean;
  inDialog: boolean;
  onDone?: () => void;
  onCancel?: () => void;
}

/** The form alone; the /dev/ui gallery shows it in each state. */
export function AccountActionForm({
  detail,
  owner,
  now,
  siteKey,
  preview,
  inDialog,
  onDone,
  onCancel,
}: AccountActionFormProps) {
  const router = useRouter();
  const prefix = `account-${useId().replace(/:/g, "")}`;
  const [picked, setPicked] = useState<AccountChoice | "">("");
  const [notice, setNotice] = useState<Reason | "">("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState<{ text: string | null; failure: ApiFailure } | null>(null);
  const [sending, setSending] = useState(false);
  const [reauth, setReauth] = useState<Action | null>(null);

  const suspendedUntil = detail.suspended_until;
  const options = accountActionOptions({
    owner,
    account: detail.account_status,
    suspendedUntil: suspendedUntil === null ? null : new Date(suspendedUntil),
    hasAvatar: detail.has_avatar,
    nameSystem: detail.name_system,
    now: new Date(now),
  });
  // After a conflict the page reads the account again: a choice no longer offered is dropped.
  const choice =
    options.find((option) => option.choice === picked && option.blocked === null)?.choice ?? "";
  const needsNotice = choice !== "" && !isLift(choice);

  async function send(path: string, body: Record<string, unknown>): Promise<void> {
    setSending(true);
    const result = await api.request(path, { body });
    setSending(false);
    if (result.ok) {
      setPicked("");
      setNotice("");
      setReason("");
      setConfirmed(false);
      onDone?.();
      return;
    }
    if (result.code === "REAUTH_REQUIRED") {
      setReauth(() => () => send(path, body));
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
      setErrors({ notice: t("admin.accountAction.noticeRequired") });
      focusField(`${prefix}-notice`);
      return;
    }
    if (result.code === "STATE_CONFLICT") router.refresh();
    setProblem({ text: actionProblem(result), failure: result });
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (sending) return;
    setProblem(null);
    if (choice === "") {
      setErrors({ choice: t("admin.accountAction.choiceRequired") });
      const first = options.find((option) => option.blocked === null)?.choice ?? "warning";
      focusField(`${prefix}-choice-${first}`);
      return;
    }
    if (needsNotice && notice === "") {
      setErrors({ notice: t("admin.accountAction.noticeRequired") });
      focusField(`${prefix}-notice`);
      return;
    }
    const parsed = parseAdminReason(reason);
    if (!parsed.ok) {
      setErrors({ reason: adminReasonError(parsed.error) });
      focusField(`${prefix}-reason`);
      return;
    }
    if (choice === "ban" && !confirmed) {
      setErrors({ confirm: t("admin.decision.banConfirmRequired") });
      focusField(`${prefix}-confirm`);
      return;
    }
    setErrors({});
    if (preview) return;
    // Task 7.5 (DEC115 e): the name and the avatar are API118's, with the profile's version.
    if (isProfileAction(choice)) {
      void send(routes.api.adminProfileModeration(detail.id), {
        action: choice,
        reason: parsed.value,
        notice_reason: notice,
        expected_version: detail.profile_version,
      });
      return;
    }
    void send(routes.api.adminAccountAction(detail.id), {
      ...ACCOUNT_CHOICE_INPUT[choice],
      reason: parsed.value,
      ...(needsNotice ? { notice_reason: notice } : {}),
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

  const footError = errors.choice ?? errors.notice ?? errors.reason ?? errors.confirm;
  return (
    <form
      className={cx(styles.decisionForm, inDialog && reportStyles.sheet)}
      method="post"
      noValidate
      onSubmit={submit}
      data-account-form=""
    >
      <div className={cx(styles.decisionFields, inDialog && reportStyles.scroll)}>
        {/* Owner review of 7.4 (item 2): beside the panel (1440) the page's head already says the
            suspension and its end; the dialog covers it, so there the whole line stays. */}
        {detail.account_status === "suspended" &&
          suspendedUntil !== null &&
          (inDialog ? (
            <p className={styles.accountLine} data-account-current="full">
              {t("admin.decision.current.suspended", { date: formatDateTime(suspendedUntil) })}
            </p>
          ) : (
            <p className={styles.shortLine} data-account-current="short">
              {t("admin.accountAction.suspendedShort")}
            </p>
          ))}
        {detail.account_status === "banned" && (
          <p className={styles.accountLine}>{t("admin.decision.current.banned")}</p>
        )}
        <ChoiceCards
          name={`${prefix}-choice`}
          legend={t("admin.accountAction.legend")}
          options={options.map((option) => ({
            value: option.choice,
            label: t(`admin.accountAction.options.${option.choice}`),
            hint: t(`admin.accountAction.effect.${option.choice}`),
            ...(option.blocked === null
              ? {}
              : { disabledReason: t(`admin.decision.blocked.${option.blocked}`) }),
          }))}
          value={choice}
          onChange={(value) => {
            setPicked(value as AccountChoice);
            setErrors({});
          }}
          error={errors.choice}
          compact
        />
        {needsNotice && (
          <Select
            id={`${prefix}-notice`}
            label={t("admin.decision.notice")}
            hint={t("admin.accountAction.noticeHint")}
            placeholder={t("admin.accountAction.noticePlaceholder")}
            error={errors.notice}
            value={notice}
            onChange={(event) => {
              setNotice(event.target.value as Reason);
              setErrors((current) => ({ ...current, notice: undefined }));
            }}
            options={noticeReasonsFor("user").map((value) => ({
              value,
              label: t(`reports.reason.${value}.label`),
            }))}
          />
        )}
        <TextArea
          id={`${prefix}-reason`}
          label={t("admin.accountAction.reason")}
          hint={t("admin.accountAction.reasonHint")}
          maxChars={ADMIN_REASON_MAX}
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          error={errors.reason}
        />
        {choice === "ban" && (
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
            <FailureAlert title={t("admin.accountAction.error")} failure={problem.failure} />
          ) : (
            <Alert variant="danger" title={t("admin.accountAction.error")} live>
              <p>{problem.text}</p>
            </Alert>
          ))}
        <div className={dialogStyles.actions}>
          <SubmitButton
            variant={choice === "ban" ? "danger" : "primary"}
            loading={sending}
            loadingLabel={t("admin.decision.submitting")}
          >
            {choice === "ban" ? t("admin.decision.submitBan") : t("admin.accountAction.submit")}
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

function actionProblem(failure: ApiFailure): string | null {
  switch (failure.code) {
    case "STATE_CONFLICT":
      return t("admin.accountAction.stateConflict");
    case "FORBIDDEN":
      return t("admin.accountAction.forbidden");
    case "SELF_ACTION":
      return t("admin.accountAction.self");
    case "NOT_FOUND":
      return t("admin.account.notFoundBody");
    case "RATE_LIMITED":
      return t("admin.decision.rateLimited");
    default:
      return null;
  }
}
