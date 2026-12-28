"use client";
// The third step of «أضف مشرفاً» (task m3, DEC109 e, DEC117 i, API101): what happens, the reason and
// the button. platform_owner_reauth: REAUTH_REQUIRED shows the password step, then the grant runs
// again by itself; ADMIN_SESSION_EXPIRED reloads the page (the admin gate). After it, the success
// takes the form's place and has the focus.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { parseAdminReason } from "@souq/domain";
import { t } from "@souq/i18n";
import { api, type ApiFailure } from "../../lib/client/api";
import { routes } from "../../lib/routes";
import { ReauthForm } from "../account/ReauthForm";
import { FailureAlert } from "../auth/messages";
import { SafeText } from "../text/SafeText";
import { Alert } from "../ui/Alert";
import { LinkButton } from "../ui/Button";
import { SubmitButton } from "../ui/SubmitButton";
import { adminReasonError } from "./ActionFrame";
import { ReasonField } from "./ReasonField";
import styles from "./admin.module.css";

const REASON_ID = "grant-reason";

function grantProblem(failure: ApiFailure): string | null {
  switch (failure.code) {
    case "NOT_FOUND":
      return t("admin.grant.notFound");
    case "SELF_ACTION":
      return t("admin.grant.self");
    case "STATE_CONFLICT":
      return t("admin.grant.exists");
    case "VALIDATION_FAILED":
      return failure.fieldErrors.some((item) => item.field === "user_id")
        ? t("admin.grant.notActive")
        : null;
    default:
      return null;
  }
}

export interface GrantFormProps {
  member: { id: string; name: string };
  /** The second step. */
  backHref: string;
  siteKey: string;
  /** The /dev/ui gallery only: no request. */
  preview?: boolean;
}

export function GrantForm({ member, backHref, siteKey, preview = false }: GrantFormProps) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [reauth, setReauth] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiFailure | null>(null);
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (done || problem !== null) feedback.current?.focus();
  }, [done, problem]);

  async function send(value: string): Promise<void> {
    setBusy(true);
    const result = await api.request(routes.api.adminRole(member.id, "moderator"), {
      method: "PUT",
      body: { reason: value },
    });
    setBusy(false);
    if (result.ok) {
      setDone(true);
      return;
    }
    if (result.code === "REAUTH_REQUIRED") {
      setReauth(value);
      return;
    }
    if (result.code === "ADMIN_SESSION_EXPIRED") {
      router.refresh();
      return;
    }
    const field = result.fieldErrors.find((item) => item.field === "reason");
    if (result.code === "VALIDATION_FAILED" && field !== undefined) {
      setError(adminReasonError(field.code));
      document.getElementById(REASON_ID)?.focus();
      return;
    }
    setProblem(result);
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    const parsed = parseAdminReason(reason);
    if (!parsed.ok) {
      setError(adminReasonError(parsed.error));
      document.getElementById(REASON_ID)?.focus();
      return;
    }
    setError(undefined);
    if (!preview) void send(parsed.value);
  }

  if (done) {
    return (
      <>
        <div ref={feedback} tabIndex={-1} className={styles.feedback}>
          <Alert variant="success" title={t("ui.alert.success")} live>
            <SafeText
              text={t("admin.grant.done", { name: member.name })}
              newTabLabel={t("ui.newTab")}
              links={false}
            />
          </Alert>
        </div>
        <div className={styles.footRow}>
          <LinkButton href={routes.admin.roles} size="lg">
            {t("admin.grant.toRoles")}
          </LinkButton>
        </div>
      </>
    );
  }

  if (reauth !== null) {
    return (
      <div data-reauth-step="">
        <ReauthForm
          siteKey={siteKey}
          expired
          line={t("admin.reauth.needed")}
          onDone={() => {
            setReauth(null);
            void send(reauth);
          }}
          onCancel={() => {
            setReauth(null);
          }}
          cancelLabel={t("admin.reauth.cancel")}
        />
      </div>
    );
  }

  const text = problem === null ? null : grantProblem(problem);
  return (
    <form
      className={styles.stack}
      method="post"
      noValidate
      aria-label={t("admin.grant.title")}
      onSubmit={submit}
    >
      <p>
        <SafeText
          text={t("admin.grant.confirm", { name: member.name })}
          newTabLabel={t("ui.newTab")}
          links={false}
        />
      </p>
      <ReasonField
        id={REASON_ID}
        label={t("admin.grant.reason")}
        value={reason}
        onChange={setReason}
        examples={[t("admin.examples.role.helps"), t("admin.examples.role.covers")]}
        error={error}
      />
      <div ref={feedback} tabIndex={-1} className={styles.feedback}>
        {problem !== null &&
          (text === null ? (
            <FailureAlert title={t("admin.grant.error")} failure={problem} />
          ) : (
            <Alert variant="danger" title={t("admin.grant.error")} live>
              {text}
            </Alert>
          ))}
      </div>
      <div className={styles.footRow}>
        <SubmitButton size="lg" loading={busy} loadingLabel={t("admin.grant.submitting")}>
          {t("admin.grant.submit")}
        </SubmitButton>
        <LinkButton href={backHref} variant="secondary" size="lg">
          {t("admin.grant.previous")}
        </LinkButton>
      </div>
    </form>
  );
}
