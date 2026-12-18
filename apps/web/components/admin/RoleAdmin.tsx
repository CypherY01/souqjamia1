"use client";
// /admin/roles (task 7.1, FR77, DEC29, DEC109 e, API100 to API102): the owner grants and revokes
// the moderator role, with a reason each time.
//  - The grant form takes the member's public profile link (or bare id): API087's account search
//    comes with task 7.4.
//  - Revoking asks for its reason in a dialog first.
//  - Both are platform_owner_reauth: REAUTH_REQUIRED shows the password form, then the action
//    runs again by itself. ADMIN_SESSION_EXPIRED reloads the page, which shows the admin gate.
//  - After a change the server part reloads (router.refresh), a polite status says what changed
//    and focus goes to it.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { memberIdFrom, parseAdminReason, ADMIN_REASON_MAX } from "@souq/domain";
import { t } from "@souq/i18n";
import type { RoleGrant } from "../../lib/admin/roles";
import { api, type ApiFailure } from "../../lib/client/api";
import { routes } from "../../lib/routes";
import { ReauthForm } from "../account/ReauthForm";
import { FailureAlert } from "../auth/messages";
import { SafeText } from "../text/SafeText";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { DateTimeText } from "../ui/Display";
import { TextField } from "../ui/Field";
import { SubmitButton } from "../ui/SubmitButton";
import { TextArea } from "../ui/TextArea";
import styles from "./admin.module.css";

type Action = () => Promise<void>;

function textOf(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

function reasonError(code: string | undefined): string | undefined {
  if (code === undefined) return undefined;
  return code === "too_long" ? t("admin.reasonTooLong") : t("admin.reasonRequired");
}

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

export interface RoleAdminProps {
  grants: RoleGrant[];
  siteKey: string;
  /** The /dev/ui gallery only: no request. */
  preview?: boolean;
}

export function RoleAdmin({ grants, siteKey, preview = false }: RoleAdminProps) {
  const router = useRouter();
  const [pending, setPending] = useState<Action | null>(null);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState<{
    title: string;
    text: string | null;
    failure: ApiFailure;
  } | null>(null);
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== "" || problem !== null) feedback.current?.focus();
  }, [status, problem]);

  /** The common answers of an admin write; true when the caller has nothing more to do. */
  function handled(failure: ApiFailure, retry: Action): boolean {
    if (failure.code === "REAUTH_REQUIRED") {
      setPending(() => retry);
      return true;
    }
    if (failure.code === "ADMIN_SESSION_EXPIRED") {
      router.refresh();
      return true;
    }
    return false;
  }

  const active = grants.filter((grant) => grant.revoked_at === null);
  const revoked = grants.filter((grant) => grant.revoked_at !== null);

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
            <FailureAlert title={problem.title} failure={problem.failure} />
          ) : (
            <Alert variant="danger" title={problem.title} live>
              {problem.text}
            </Alert>
          ))}
      </div>

      {pending !== null && (
        <section className={styles.section} aria-label={t("admin.reauth.needed")}>
          <p className={styles.intro}>{t("admin.reauth.needed")}</p>
          <ReauthForm
            siteKey={siteKey}
            expired
            onDone={() => {
              const retry = pending;
              setPending(null);
              void retry();
            }}
          />
        </section>
      )}

      <GrantForm
        preview={preview}
        onDone={() => {
          setProblem(null);
          setStatus(t("admin.grant.done"));
          router.refresh();
        }}
        onFailure={(failure, retry) => {
          setStatus("");
          if (handled(failure, retry)) return;
          setProblem({ title: t("admin.grant.error"), text: grantProblem(failure), failure });
        }}
      />

      <section className={styles.section} aria-labelledby="roles-active">
        <h2 id="roles-active">{t("admin.grants.active")}</h2>
        <ul className={styles.list}>
          {active.map((grant) => (
            <li key={grant.id}>
              <GrantCard grant={grant}>
                {grant.role === "moderator" && (
                  <RevokeControl
                    grant={grant}
                    preview={preview}
                    onDone={() => {
                      setProblem(null);
                      setStatus(t("admin.revoke.done"));
                      router.refresh();
                    }}
                    onFailure={(failure, retry) => {
                      setStatus("");
                      if (handled(failure, retry)) return;
                      setProblem({
                        title: t("admin.revoke.error"),
                        text: failure.code === "STATE_CONFLICT" ? t("admin.revoke.gone") : null,
                        failure,
                      });
                    }}
                  />
                )}
              </GrantCard>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="roles-history">
        <h2 id="roles-history">{t("admin.grants.history")}</h2>
        {revoked.length === 0 ? (
          <p className={styles.intro}>{t("admin.grants.empty")}</p>
        ) : (
          <ul className={styles.list}>
            {revoked.map((grant) => (
              <li key={grant.id}>
                <GrantCard grant={grant} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function GrantCard({ grant, children }: { grant: RoleGrant; children?: React.ReactNode }) {
  return (
    <article className={styles.grant} aria-label={grant.display_name}>
      <div className={styles.grantHead}>
        <p className={styles.grantName}>
          <a href={routes.profile(grant.user_id)}>
            <bdi>{grant.display_name}</bdi>
          </a>
        </p>
        <Badge variant="neutral">{t(`admin.roles.${grant.role}`)}</Badge>
      </div>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>{t("admin.grants.grantedAt")}</dt>
          <dd>
            <DateTimeText value={grant.granted_at} />
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>{t("admin.grants.grantedBy")}</dt>
          <dd>
            {grant.granted_by_name === null ? (
              t("admin.grants.bootstrap")
            ) : (
              <bdi>{grant.granted_by_name}</bdi>
            )}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>{t("admin.grants.reason")}</dt>
          <dd>
            {/* Owner review of 7.1, item 1: the owner grant comes from the bootstrap only (no
                granter, CHECK role_grant_granter); its stored reason is a marker, never shown. */}
            {grant.role === "owner" && grant.granted_by === null ? (
              t("admin.grants.bootstrapReason")
            ) : (
              <SafeText text={grant.reason} newTabLabel={t("ui.newTab")} links={false} />
            )}
          </dd>
        </div>
        {grant.revoked_at !== null && (
          <>
            <div className={styles.fact}>
              <dt>{t("admin.grants.revokedAt")}</dt>
              <dd>
                <DateTimeText value={grant.revoked_at} />
              </dd>
            </div>
            {grant.revoked_by_name !== null && (
              <div className={styles.fact}>
                <dt>{t("admin.grants.revokedBy")}</dt>
                <dd>
                  <bdi>{grant.revoked_by_name}</bdi>
                </dd>
              </div>
            )}
            {grant.revoke_reason !== null && (
              <div className={styles.fact}>
                <dt>{t("admin.grants.revokeReason")}</dt>
                <dd>
                  <SafeText text={grant.revoke_reason} newTabLabel={t("ui.newTab")} links={false} />
                </dd>
              </div>
            )}
          </>
        )}
      </dl>
      {children}
    </article>
  );
}

interface ActionProps {
  preview: boolean;
  onDone: () => void;
  onFailure: (failure: ApiFailure, retry: Action) => void;
}

function GrantForm({ preview, onDone, onFailure }: ActionProps) {
  const [memberError, setMemberError] = useState<string | undefined>(undefined);
  const [reasonErr, setReasonErr] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  async function send(userId: string, reason: string): Promise<void> {
    setBusy(true);
    const result = await api.request(routes.api.adminRole(userId, "moderator"), {
      method: "PUT",
      body: { reason },
    });
    setBusy(false);
    if (result.ok) {
      form.current?.reset();
      onDone();
      return;
    }
    if (result.code === "VALIDATION_FAILED") {
      const code = result.fieldErrors.find((item) => item.field === "reason")?.code;
      if (code !== undefined) {
        setReasonErr(reasonError(code));
        return;
      }
    }
    onFailure(result, () => send(userId, reason));
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (preview || busy) return;
    const data = new FormData(event.currentTarget);
    const member = memberIdFrom(textOf(data.get("member")));
    const reason = parseAdminReason(textOf(data.get("reason")));
    setMemberError(member === null ? t("admin.grant.memberInvalid") : undefined);
    setReasonErr(reason.ok ? undefined : reasonError(reason.error));
    if (member === null) {
      document.getElementById("grant-member")?.focus();
      return;
    }
    if (!reason.ok) {
      document.getElementById("grant-reason")?.focus();
      return;
    }
    void send(member, reason.value);
  }

  return (
    <form
      ref={form}
      className={styles.form}
      method="post"
      noValidate
      aria-labelledby="grant-title"
      onSubmit={onSubmit}
    >
      <h2 id="grant-title">{t("admin.grant.title")}</h2>
      <TextField
        id="grant-member"
        name="member"
        label={t("admin.grant.member")}
        hint={t("admin.grant.memberHint")}
        error={memberError}
        dir="ltr"
        autoComplete="off"
      />
      <TextArea
        id="grant-reason"
        name="reason"
        label={t("admin.grant.reason")}
        maxChars={ADMIN_REASON_MAX}
        error={reasonErr}
        rows={3}
      />
      <SubmitButton loading={busy} loadingLabel={t("admin.grant.submitting")}>
        {t("admin.grant.submit")}
      </SubmitButton>
    </form>
  );
}

function RevokeControl({ grant, preview, onDone, onFailure }: ActionProps & { grant: RoleGrant }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const fieldId = `revoke-reason-${grant.id}`;

  async function send(reason: string): Promise<void> {
    setBusy(true);
    const result = await api.request(routes.api.adminRole(grant.user_id, grant.role), {
      method: "DELETE",
      body: { reason },
    });
    setBusy(false);
    if (result.ok) {
      onDone();
      return;
    }
    onFailure(result, () => send(reason));
  }

  return (
    <Dialog
      triggerLabel={t("admin.revoke.open")}
      triggerVariant="secondary"
      triggerSize="sm"
      title={t("admin.revoke.title")}
      closeLabel={t("admin.revoke.cancel")}
      actions={
        <Button
          variant="danger"
          loading={busy}
          loadingLabel={t("admin.revoke.submitting")}
          onClick={(event) => {
            const field = document.getElementById(fieldId);
            const reason = parseAdminReason(
              field instanceof HTMLTextAreaElement ? field.value : "",
            );
            if (!reason.ok) {
              setError(reasonError(reason.error));
              field?.focus();
              return;
            }
            setError(undefined);
            event.currentTarget.closest("dialog")?.close();
            if (!preview) void send(reason.value);
          }}
        >
          {t("admin.revoke.confirm")}
        </Button>
      }
    >
      <p>{t("admin.revoke.body")}</p>
      <TextArea
        id={fieldId}
        name="revoke_reason"
        label={t("admin.revoke.reason")}
        maxChars={ADMIN_REASON_MAX}
        error={error}
        rows={3}
      />
    </Dialog>
  );
}
