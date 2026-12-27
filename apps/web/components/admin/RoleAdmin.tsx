"use client";
// /admin/roles (tasks 7.1 and m3, FR77, DEC29, DEC109 e, DEC117 i and j, API102): who has a role now,
// and the revoked roles folded under them.
//  - «اسحب الدور» asks for its reason in a dialog first. It is platform_owner_reauth:
//    REAUTH_REQUIRED shows the password form, then the revocation runs again by itself.
//    ADMIN_SESSION_EXPIRED reloads the page, which shows the admin gate.
//  - After it the server part reloads (router.refresh), a polite status says so and has the focus.
//  - Adding a moderator is a page of its own (/admin/roles/add).
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { parseAdminReason } from "@souq/domain";
import { formatDate, t } from "@souq/i18n";
import type { RoleGrant } from "../../lib/admin/roles";
import { api, type ApiFailure } from "../../lib/client/api";
import { routes } from "../../lib/routes";
import { ReauthForm } from "../account/ReauthForm";
import { FailureAlert } from "../auth/messages";
import { SafeText } from "../text/SafeText";
import { Alert } from "../ui/Alert";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { adminReasonError } from "./ActionFrame";
import { ReasonField } from "./ReasonField";
import styles from "./admin.module.css";

type Action = () => Promise<void>;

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
  const [problem, setProblem] = useState<{ text: string | null; failure: ApiFailure } | null>(null);
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== "" || problem !== null) feedback.current?.focus();
  }, [status, problem]);

  function failed(failure: ApiFailure, retry: Action): void {
    setStatus("");
    if (failure.code === "REAUTH_REQUIRED") {
      setPending(() => retry);
      return;
    }
    if (failure.code === "ADMIN_SESSION_EXPIRED") {
      router.refresh();
      return;
    }
    setProblem({
      text: failure.code === "STATE_CONFLICT" ? t("admin.revoke.gone") : null,
      failure,
    });
  }

  // The owner first.
  const active = grants
    .filter((grant) => grant.revoked_at === null)
    .sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner"));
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
            <FailureAlert title={t("admin.revoke.error")} failure={problem.failure} />
          ) : (
            <Alert variant="danger" title={t("admin.revoke.error")} live>
              {problem.text}
            </Alert>
          ))}
      </div>

      {pending !== null && (
        <section className={styles.panelCard} aria-label={t("admin.reauth.needed")}>
          <p>{t("admin.reauth.needed")}</p>
          <ReauthForm
            siteKey={siteKey}
            expired
            onDone={() => {
              const retry = pending;
              setPending(null);
              void retry();
            }}
            onCancel={() => {
              setPending(null);
            }}
            cancelLabel={t("admin.reauth.cancel")}
          />
        </section>
      )}

      <section className={styles.panelCard} aria-label={t("admin.grants.active")}>
        <ul className={styles.rows}>
          {active.map((grant) => (
            <GrantRow key={grant.id} grant={grant} meta={activeText(grant)}>
              {grant.role === "moderator" && (
                <RevokeControl
                  grant={grant}
                  preview={preview}
                  onDone={() => {
                    setProblem(null);
                    setStatus(t("admin.revoke.done"));
                    router.refresh();
                  }}
                  onFailure={failed}
                />
              )}
            </GrantRow>
          ))}
        </ul>
      </section>

      {revoked.length > 0 && (
        <details
          className={`${styles.panelCard ?? ""} ${styles.revoked ?? ""}`}
          data-roles-revoked=""
        >
          <summary>{t("admin.grants.revoked", { count: String(revoked.length) })}</summary>
          <ul className={styles.rows}>
            {revoked.map((grant) => (
              <GrantRow
                key={grant.id}
                grant={grant}
                meta={t("admin.grants.range", {
                  from: formatDate(grant.granted_at),
                  to: formatDate(grant.revoked_at ?? grant.granted_at),
                })}
                reason={
                  grant.revoke_reason === null
                    ? undefined
                    : t("admin.grants.revokeReason", { reason: grant.revoke_reason })
                }
              />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** Owner review of 7.1, item 1: the bootstrap's stored reason is a marker, never shown. */
function activeText(grant: RoleGrant): string {
  const date = formatDate(grant.granted_at);
  return grant.granted_by === null
    ? t("admin.grants.since", { date })
    : t("admin.grants.sinceReason", { date, reason: grant.reason });
}

function GrantRow({
  grant,
  meta,
  reason,
  children,
}: {
  grant: RoleGrant;
  meta: string;
  reason?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <li className={styles.person} data-role-grant={grant.role}>
      <Avatar name={grant.display_name} image={null} size="sm" decorative />
      <div className={styles.personText}>
        <p>
          <b>
            <bdi>{grant.display_name}</bdi>
          </b>{" "}
          <Badge variant="neutral">{t(`admin.roles.${grant.role}`)}</Badge>
        </p>
        <p className={styles.quiet}>
          <SafeText text={meta} newTabLabel={t("ui.newTab")} links={false} />
        </p>
        {reason !== undefined && (
          <p className={styles.quiet}>
            <SafeText text={reason} newTabLabel={t("ui.newTab")} links={false} />
          </p>
        )}
      </div>
      {children}
    </li>
  );
}

interface RevokeProps {
  grant: RoleGrant;
  preview: boolean;
  onDone: () => void;
  onFailure: (failure: ApiFailure, retry: Action) => void;
}

function RevokeControl({ grant, preview, onDone, onFailure }: RevokeProps) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const fieldId = `revoke-reason-${grant.id}`;

  async function send(value: string): Promise<void> {
    setBusy(true);
    const result = await api.request(routes.api.adminRole(grant.user_id, grant.role), {
      method: "DELETE",
      body: { reason: value },
    });
    setBusy(false);
    if (result.ok) {
      onDone();
      return;
    }
    onFailure(result, () => send(value));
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
            const parsed = parseAdminReason(reason);
            if (!parsed.ok) {
              setError(adminReasonError(parsed.error));
              document.getElementById(fieldId)?.focus();
              return;
            }
            setError(undefined);
            event.currentTarget.closest("dialog")?.close();
            if (!preview) void send(parsed.value);
          }}
        >
          {t("admin.revoke.confirm")}
        </Button>
      }
    >
      <p>{t("admin.revoke.body")}</p>
      <ReasonField
        id={fieldId}
        label={t("admin.revoke.reason")}
        value={reason}
        onChange={setReason}
        examples={[t("admin.examples.role.busy"), t("admin.examples.role.ended")]}
        error={error}
      />
    </Dialog>
  );
}
