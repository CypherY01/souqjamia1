"use client";

// Item ح (task m1): the optional email groups as on/off switches in «حسابي» (/account#email),
// saved through API029 (FR68, DEC49, DEC65) as soon as one is turned. No explanations, and the
// required email (BR38, SEC11) has no switch and no text here. Every group stays off until the
// member turns it on. The four values are sent together with the version.
//   200  saved: the new values and version, a short «حُفظ.» in a status line.
//   409  STATE_CONFLICT: the preferences changed elsewhere since the page opened; the switch goes
//        back and a reload shows the current ones.
//   Anything else: the switch goes back and the failure alert shows.
// The switches wait for hydration (task 4.0, item C), and one save runs at a time.
import { useState } from "react";
import { EMAIL_GROUPS, type EmailGroup } from "@souq/domain";
import { t } from "@souq/i18n";
import { api, type ApiFailure } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import { routes } from "../../lib/routes";
import { FailureAlert } from "../auth/messages";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import styles from "./preferences.module.css";

export type PreferencesBlocked = "EMAIL_NOT_CONFIRMED" | "TERMS_NOT_ACKNOWLEDGED";

type Groups = Record<EmailGroup, boolean>;

interface EmailPreferencesProps {
  initial: { groups: Groups; version: number };
  blocked: PreferencesBlocked | null;
  /** The /dev/ui preview sends nothing. */
  preview?: boolean;
  idPrefix?: string;
}

interface PreferencesData {
  email_groups: Groups;
  version: number;
}

type Status = "saving" | "saved" | "conflict" | null;

export function EmailPreferences({
  initial,
  blocked,
  preview = false,
  idPrefix = "email-group",
}: EmailPreferencesProps) {
  const hydrated = useHydrated();
  const [groups, setGroups] = useState<Groups>(initial.groups);
  const [version, setVersion] = useState(initial.version);
  const [status, setStatus] = useState<Status>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const unavailable = !hydrated || blocked !== null;

  async function onToggle(group: EmailGroup, on: boolean): Promise<void> {
    if (unavailable || status === "saving") return;
    const before = groups;
    const next = { ...groups, [group]: on };
    setGroups(next);
    setFailure(null);
    setStatus("saving");
    if (preview) {
      setVersion(version + 1);
      setStatus("saved");
      return;
    }
    const result = await api.request<PreferencesData>(routes.api.preferences, {
      method: "PATCH",
      body: { email_groups: next, expected_version: version },
    });
    if (result.ok) {
      setGroups(result.data.email_groups);
      setVersion(result.data.version);
      setStatus("saved");
      return;
    }
    setGroups(before);
    if (result.code === "STATE_CONFLICT") {
      setStatus("conflict");
      return;
    }
    setStatus(null);
    setFailure(result);
  }

  const reasonId = `${idPrefix}-blocked`;
  return (
    <div className={styles.preferences}>
      <fieldset
        className={styles.groups}
        aria-describedby={blocked === null ? undefined : reasonId}
      >
        <legend className={styles.legend}>{t("notifications.preferences.legend")}</legend>
        {EMAIL_GROUPS.map((group) => {
          const id = `${idPrefix}-${group}`;
          return (
            <div key={group} className={styles.switchRow}>
              <label htmlFor={id}>{t(`notifications.preferences.groups.${group}`)}</label>
              <span className={styles.switch}>
                <input
                  id={id}
                  type="checkbox"
                  role="switch"
                  className={styles.input}
                  checked={groups[group]}
                  disabled={unavailable}
                  aria-busy={status === "saving" ? true : undefined}
                  onChange={(event) => {
                    void onToggle(group, event.currentTarget.checked);
                  }}
                />
                <span className={styles.track} aria-hidden="true" />
              </span>
            </div>
          );
        })}
      </fieldset>
      {blocked !== null && (
        <p id={reasonId} className={styles.reason}>
          {t(`notifications.preferences.blocked.${blocked}`)}
        </p>
      )}
      <p className={styles.status} role="status">
        {status === "saving" && t("notifications.preferences.saving")}
        {status === "saved" && t("notifications.preferences.saved")}
      </p>
      {status === "conflict" && (
        <Alert variant="warning" title={t("notifications.preferences.conflict.title")} live>
          <p>{t("notifications.preferences.conflict.body")}</p>
          <p>
            <Button
              variant="secondary"
              onClick={() => {
                window.location.reload();
              }}
            >
              {t("notifications.preferences.conflict.reload")}
            </Button>
          </p>
        </Alert>
      )}
      {failure !== null && (
        <FailureAlert title={t("notifications.preferences.formError")} failure={failure} />
      )}
    </div>
  );
}
