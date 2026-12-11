"use client";

// «الصورة الشخصية» on /account/profile (task 4.7, FR61, DEC54, DEC88, owner item h): the member
// uploads one avatar-purpose image (API037 to API039, lib/client/upload.ts), then saves it alone
// with API016 (avatar_id and expected_version), or removes the current one (avatar_id: null). A
// change counts in DEC78's ten edits an hour. Removal needs no confirmation: it can be undone.
//   200  saved or removed: a notice that takes the focus, and a refresh (the page shows «الصورة
//        قيد التجهيز» until avatar.publish has made the public copies).
//   409  STATE_CONFLICT: the profile changed elsewhere; reload before trying again.
//   422  MEDIA_INVALID or MEDIA_NOT_READY (TC75). 429: the DEC78 wait. Anything else: the alert.
// The version is the newest of the page's and this form's last answer, so a save of the name
// form (router.refresh) does not make this one stale.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { IMAGE_MIME_TYPES } from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { FailureAlert } from "../../../components/auth/messages";
import { UploadStatus } from "../../../components/media/UploadStatus";
import { Alert } from "../../../components/ui/Alert";
import { Avatar } from "../../../components/ui/Avatar";
import { SubmitButton } from "../../../components/ui/SubmitButton";
import { api, type ApiFailure } from "../../../lib/client/api";
import {
  followUpload,
  recheckable,
  removeUpload,
  uploadImage,
  type UploadState,
} from "../../../lib/client/upload";
import { useHydrated } from "../../../lib/client/use-hydrated";
import type { ImageSet } from "../../../lib/media/public";
import { routes } from "../../../lib/routes";
import type { Blocked } from "./ProfileForm";
import styles from "./profile.module.css";

interface AvatarFormProps {
  name: string;
  avatar: ImageSet | null;
  pending: boolean;
  version: number;
  blocked: Blocked | null;
}

interface MeData {
  version: number;
}

type Notice = "saved" | "removed" | "conflict" | "invalid" | "notReady" | null;

interface Upload {
  file: File;
  state: UploadState;
}

const INPUT_ID = "avatar-file";

export function AvatarForm({ name, avatar, pending, version, blocked }: AvatarFormProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [answered, setAnswered] = useState(0);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [submitting, setSubmitting] = useState<"save" | "remove" | null>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const generation = useRef(0);

  useEffect(() => {
    if (failure !== null || notice !== null) feedback.current?.focus();
  }, [failure, notice]);

  function start(file: File): void {
    generation.current += 1;
    const mine = generation.current;
    setNotice(null);
    setFailure(null);
    void uploadImage(file, "avatar", (state) => {
      if (generation.current === mine) setUpload({ file, state });
    });
  }

  /** Item ل (task m1): a slow upload is asked again (API039), any other failure sent again. */
  function recheck(): void {
    if (upload === null) return;
    const { file, state } = upload;
    if (!recheckable(state)) {
      start(file);
      return;
    }
    generation.current += 1;
    const mine = generation.current;
    void followUpload(state.uploadId, (next) => {
      if (generation.current === mine) setUpload({ file, state: next });
    });
  }

  async function discard(): Promise<void> {
    const id = upload?.state.uploadId ?? null;
    generation.current += 1;
    setUpload(null);
    if (id !== null) await removeUpload(id);
  }

  async function send(avatarId: string | null, action: "save" | "remove"): Promise<void> {
    setNotice(null);
    setFailure(null);
    setSubmitting(action);
    const result = await api.request<MeData>(routes.api.profile, {
      method: "PATCH",
      body: { avatar_id: avatarId, expected_version: Math.max(version, answered) },
    });
    setSubmitting(null);
    if (result.ok) {
      setAnswered(result.data.version);
      generation.current += 1;
      setUpload(null);
      setNotice(action === "save" ? "saved" : "removed");
      router.refresh();
      return;
    }
    if (result.code === "STATE_CONFLICT") setNotice("conflict");
    else if (result.code === "MEDIA_INVALID") setNotice("invalid");
    else if (result.code === "MEDIA_NOT_READY") setNotice("notReady");
    else setFailure(result);
  }

  function onSave(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    const id = upload?.state.phase === "ready" ? upload.state.uploadId : null;
    if (id !== null) void send(id, "save");
  }

  function onRemove(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    void send(null, "remove");
  }

  const ready = upload?.state.phase === "ready" && upload.state.uploadId !== null;
  const blockedReason = blocked === null ? undefined : t(`account.profile.blocked.${blocked}`);

  return (
    <section className={styles.avatarSection} aria-labelledby="avatar-title">
      <h2 id="avatar-title">{t("profile.avatar.title")}</h2>
      <p className={styles.intro}>{t("profile.avatar.intro")}</p>
      {(notice !== null || failure !== null) && (
        <div ref={feedback} tabIndex={-1} className={styles.feedback}>
          {notice === "saved" && <Alert variant="success" title={t("profile.avatar.saved")} live />}
          {notice === "removed" && (
            <Alert variant="success" title={t("profile.avatar.removed")} live />
          )}
          {notice === "conflict" && (
            <Alert variant="warning" title={t("profile.avatar.conflict")} live>
              <p>
                <a href={routes.account.profile}>{t("account.profile.conflict.reload")}</a>
              </p>
            </Alert>
          )}
          {notice === "invalid" && (
            <Alert variant="danger" title={t("profile.avatar.invalid")} live />
          )}
          {notice === "notReady" && (
            <Alert variant="warning" title={t("profile.avatar.notReady")} live />
          )}
          {failure !== null &&
            (failure.code === "RATE_LIMITED" && failure.retryAfter !== null ? (
              <Alert variant="danger" title={t("profile.avatar.failed")} live>
                <p>{t("profile.avatar.rateLimited", { wait: formatWait(failure.retryAfter) })}</p>
              </Alert>
            ) : (
              <FailureAlert title={t("profile.avatar.failed")} failure={failure} />
            ))}
        </div>
      )}
      <div className={styles.avatarCurrent}>
        <Avatar name={name} image={avatar} size="lg" decorative />
        <div>
          <p className={styles.avatarLabel}>{t("profile.avatar.current")}</p>
          {pending && <p className={styles.hint}>{t("profile.avatar.pending")}</p>}
        </div>
      </div>
      <form className={styles.form} method="post" noValidate onSubmit={onSave}>
        <div>
          <label className={styles.fileLabel} htmlFor={INPUT_ID}>
            {t("media.picker.label")}
          </label>
          <input
            id={INPUT_ID}
            className={styles.fileInput}
            type="file"
            accept={IMAGE_MIME_TYPES.join(",")}
            disabled={!hydrated || blocked !== null}
            aria-describedby={`${INPUT_ID}-hint`}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file !== undefined) start(file);
            }}
          />
          <p id={`${INPUT_ID}-hint`} className={styles.hint}>
            {hydrated ? t("media.picker.hint") : t("ui.loading")}
          </p>
        </div>
        {upload !== null && (
          <UploadStatus
            state={upload.state}
            fileName={upload.file.name}
            purpose="avatar"
            onRetry={() => {
              recheck();
            }}
            onRemove={() => {
              void discard();
            }}
          />
        )}
        <div>
          <SubmitButton
            disabled={!ready}
            disabledReason={blockedReason}
            loading={submitting === "save"}
            loadingLabel={t("account.profile.submitting")}
          >
            {t("profile.avatar.save")}
          </SubmitButton>
        </div>
      </form>
      {(avatar !== null || pending) && (
        <form method="post" noValidate onSubmit={onRemove}>
          <SubmitButton
            variant="secondary"
            disabledReason={blockedReason}
            loading={submitting === "remove"}
            loadingLabel={t("account.profile.submitting")}
          >
            {t("profile.avatar.remove")}
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
