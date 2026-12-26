"use client";

// The profile edit (API016, task 3.5): FR49, TC21, DEC78. The name rules run here first with
// the function the server uses (parseDisplayName); the server stays the authority.
//   200  saved: the new version and values, a notice that takes the focus, and a refresh so the
//        site header shows the new name.
// Owner review 2 of m2 (item 4a): the notices go to the page's one message (ProfileFeedback), and
// «حفظ» waits until a field differs from the saved values (no «لم تغيّر شيئاً بعد»).
//   409  STATE_CONFLICT: the profile changed elsewhere since the page opened; show the current
//        values (a reload) before editing again.
//   422  the field error under its field. 429: the DEC78 wait. Anything else: the failure alert.
import { useRouter } from "next/navigation";
import { useState, type SubmitEvent } from "react";
import { isReservedDisplayName, parseDisplayName } from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { FailureAlert, fieldMessage } from "../../../components/auth/messages";
import { Alert } from "../../../components/ui/Alert";
import { SubmitButton } from "../../../components/ui/SubmitButton";
import { Select, TextField } from "../../../components/ui/Field";
import { api, type ApiFailure } from "../../../lib/client/api";
import { routes } from "../../../lib/routes";
import { useProfileFeedback } from "./ProfileFeedback";
import styles from "./profile.module.css";

export type Blocked = "EMAIL_NOT_CONFIRMED" | "TERMS_NOT_ACKNOWLEDGED";

interface ProfileValues {
  displayName: string;
  /** "" for no college. */
  collegeId: string;
  version: number;
}

interface ProfileFormProps {
  initial: ProfileValues;
  colleges: { value: string; label: string }[];
  blocked: Blocked | null;
}

interface MeData {
  display_name: string;
  college: { id: string } | null;
  version: number;
}

type Errors = Partial<Record<"display_name" | "college_id", string>>;

const NAME_ID = "profile-name";
const COLLEGE_ID = "profile-college";

export function ProfileForm({ initial, colleges, blocked }: ProfileFormProps) {
  const router = useRouter();
  const [saved, setSaved] = useState<ProfileValues>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { show, latestVersion, noteVersion } = useProfileFeedback();

  function showFailure(failure: ApiFailure): void {
    show(
      failure.code === "RATE_LIMITED" && failure.retryAfter !== null ? (
        <Alert variant="danger" title={t("account.profile.formError")} live>
          <p>{t("account.profile.rateLimited", { wait: formatWait(failure.retryAfter) })}</p>
        </Alert>
      ) : (
        <FailureAlert title={t("account.profile.formError")} failure={failure} />
      ),
    );
  }

  /** Whether the form's values differ from the saved ones (the name compared after NFC and trim). */
  function changed(form: HTMLFormElement, against: ProfileValues): boolean {
    const data = new FormData(form);
    const nameValue = data.get("display_name");
    const collegeValue = data.get("college_id");
    const name = typeof nameValue === "string" ? nameValue.normalize("NFC").trim() : "";
    const college = typeof collegeValue === "string" ? collegeValue : "";
    return name !== against.displayName || college !== against.collegeId;
  }

  function showFieldErrors(next: Errors): void {
    setErrors(next);
    if (next.display_name !== undefined) document.getElementById(NAME_ID)?.focus();
    else if (next.college_id !== undefined) document.getElementById(COLLEGE_ID)?.focus();
  }

  async function onSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const nameValue = form.get("display_name");
    const collegeValue = form.get("college_id");
    const name = parseDisplayName(typeof nameValue === "string" ? nameValue : "");
    if (!name.ok) {
      showFieldErrors({ display_name: fieldMessage("display_name", name.error) });
      return;
    }
    // DEC115 n: only a name that changes; the member keeps the one they have.
    if (name.value !== saved.displayName && isReservedDisplayName(name.value)) {
      showFieldErrors({ display_name: fieldMessage("display_name", "reserved") });
      return;
    }
    setErrors({});
    const collegeId = typeof collegeValue === "string" ? collegeValue : "";
    if (name.value === saved.displayName && collegeId === saved.collegeId) {
      setDirty(false);
      return;
    }

    setSubmitting(true);
    const result = await api.request<MeData>(routes.api.profile, {
      method: "PATCH",
      body: {
        display_name: name.value,
        college_id: collegeId === "" ? null : collegeId,
        // Task 4.7: the avatar form saves too; the newest version the page or either form knows
        // (task 7.1, owner item 10: the avatar's answer before the page's refresh lands).
        expected_version: Math.max(saved.version, initial.version, latestVersion()),
      },
    });
    setSubmitting(false);
    if (result.ok) {
      noteVersion(result.data.version);
      setSaved({
        displayName: result.data.display_name,
        collegeId: result.data.college?.id ?? "",
        version: result.data.version,
      });
      setDirty(false);
      show(<Alert variant="success" title={t("account.profile.saved")} live />);
      router.refresh();
      return;
    }
    if (result.code === "STATE_CONFLICT") {
      show(
        <Alert variant="warning" title={t("account.profile.conflict.title")} live>
          <p>{t("account.profile.conflict.body")}</p>
          <p>
            <a href={routes.account.profile}>{t("account.profile.conflict.reload")}</a>
          </p>
        </Alert>,
      );
      return;
    }
    if (result.code === "VALIDATION_FAILED") {
      const next: Errors = {};
      for (const item of result.fieldErrors) {
        if (item.field === "display_name" || item.field === "college_id") {
          next[item.field] = fieldMessage(item.field, item.code);
        }
      }
      if (Object.keys(next).length > 0) {
        showFieldErrors(next);
        return;
      }
    }
    showFailure(result);
  }

  return (
    <form
      className={styles.form}
      method="post"
      noValidate
      onSubmit={(event) => {
        void onSubmit(event);
      }}
      onChange={(event) => {
        setDirty(changed(event.currentTarget, saved));
      }}
    >
      <TextField
        id={NAME_ID}
        name="display_name"
        label={t("account.profile.name.label")}
        error={errors.display_name}
        defaultValue={initial.displayName}
        autoComplete="name"
      />
      <Select
        id={COLLEGE_ID}
        name="college_id"
        label={t("account.profile.college.label")}
        error={errors.college_id}
        placeholder={t("account.profile.college.placeholder")}
        options={colleges}
        defaultValue={initial.collegeId}
        optional
      />
      <div>
        <SubmitButton
          disabled={!dirty}
          disabledReason={blocked === null ? undefined : t(`account.profile.blocked.${blocked}`)}
          loading={submitting}
          loadingLabel={t("account.profile.submitting")}
        >
          {t("account.profile.submit")}
        </SubmitButton>
      </div>
    </form>
  );
}
