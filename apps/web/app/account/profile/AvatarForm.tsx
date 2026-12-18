"use client";

// «الصورة الشخصية» on /account/profile (task 4.7, FR61, DEC54, DEC88, owner item h): the member
// uploads one avatar-purpose image (API037 to API039, lib/client/upload.ts), then saves it alone
// with API016 (avatar_id and expected_version), or removes the current one (avatar_id: null). A
// change counts in DEC78's ten edits an hour. Removal needs no confirmation: it can be undone.
//   200  saved or removed: one message on the page (ProfileFeedback) that takes the focus.
//   409  STATE_CONFLICT: the profile changed elsewhere; reload before trying again.
//   422  MEDIA_INVALID or MEDIA_NOT_READY (TC75). 429: the DEC78 wait. Anything else: the alert.
// The version is the newest of the page's, this form's last answer and the page's shared one
// (ProfileFeedback), so a save of the name form does not make this one stale, and the reverse
// (task 7.1, owner item 10).
// Owner review 2 of m2 (item 4): after a save the member sees the new picture at once (the
// chosen file, on their device only), and while its public copies are being made (DEC88) the
// form asks API015 every 3 seconds for at most 60: when the avatar is there, the page refreshes
// by itself; past 60 seconds one warning says it is late, with «تحقق الآن». No polling while the
// tab is hidden.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type SubmitEvent } from "react";
import { IMAGE_MIME_TYPES } from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { FailureAlert } from "../../../components/auth/messages";
import { UploadStatus } from "../../../components/media/UploadStatus";
import { Alert } from "../../../components/ui/Alert";
import { Avatar } from "../../../components/ui/Avatar";
import { Button } from "../../../components/ui/Button";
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
import { useProfileFeedback } from "./ProfileFeedback";
import { ImagePlus } from "lucide-react";
import { FilePicker } from "../../../components/ui/FilePicker";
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
  avatar: ImageSet | null;
}

interface Upload {
  file: File;
  state: UploadState;
}

const INPUT_ID = "avatar-file";

/** The time now, from event handlers and timers only. */
function clock(): number {
  return Date.now();
}

/** Owner review 2 of m2: how often and how long the page asks whether the avatar is public. */
export const AVATAR_POLL_EVERY_MS = 3_000;
export const AVATAR_POLL_FOR_MS = 60_000;

export function AvatarForm({ name, avatar, pending, version, blocked }: AvatarFormProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { show, latestVersion, noteVersion } = useProfileFeedback();
  const [answered, setAnswered] = useState(0);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [submitting, setSubmitting] = useState<"save" | "remove" | null>(null);
  /** The saved file's blob: URL until the public copies are there. */
  const [localSrc, setLocalSrc] = useState<string | null>(null);
  /** When the current wait for the public copies started (null: not waiting). */
  const [waitingSince, setWaitingSince] = useState<number | null>(() => (pending ? clock() : null));
  const generation = useRef(0);

  function start(file: File): void {
    generation.current += 1;
    const mine = generation.current;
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

  const replaceLocal = useCallback((next: string | null) => {
    setLocalSrc((current) => {
      if (current !== null && current !== next) URL.revokeObjectURL(current);
      return next;
    });
  }, []);

  /** Asks API015 once: true when the avatar's public copies exist (the page then refreshes). */
  const published = useCallback(async (): Promise<boolean> => {
    const result = await api.request<MeData>(routes.api.me, { method: "GET" });
    if (!result.ok || result.data.avatar === null) return false;
    setWaitingSince(null);
    replaceLocal(null);
    show(<Alert variant="success" title={t("profile.avatar.saved")} live />, { focus: false });
    router.refresh();
    return true;
  }, [replaceLocal, router, show]);

  // The late warning's «تحقق الآن» calls the newest checkNow through this ref.
  const checkRef = useRef<() => void>(() => undefined);
  const lateAlert = useCallback(
    (again: boolean) => (
      <Alert variant="warning" title={t("profile.avatar.late")} live>
        {again && <p>{t("profile.avatar.stillLate")}</p>}
        <p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              checkRef.current();
            }}
          >
            {t("profile.avatar.checkNow")}
          </Button>
        </p>
      </Alert>
    ),
    [],
  );

  const checkNow = useCallback(async (): Promise<void> => {
    if (await published()) return;
    show(lateAlert(true), { focus: false });
  }, [lateAlert, published, show]);

  useEffect(() => {
    checkRef.current = () => {
      void checkNow();
    };
  }, [checkNow]);

  // While waiting: every 3 seconds (not while the tab is hidden), for at most 60.
  useEffect(() => {
    if (waitingSince === null) return;
    let busy = false;
    const timer = window.setInterval(() => {
      if (busy || document.visibilityState === "hidden") return;
      if (clock() - waitingSince >= AVATAR_POLL_FOR_MS) {
        window.clearInterval(timer);
        setWaitingSince(null);
        show(lateAlert(false), { focus: false });
        return;
      }
      busy = true;
      void published().finally(() => {
        busy = false;
      });
    }, AVATAR_POLL_EVERY_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [lateAlert, published, show, waitingSince]);

  async function send(avatarId: string | null, action: "save" | "remove"): Promise<void> {
    setSubmitting(action);
    const result = await api.request<MeData>(routes.api.profile, {
      method: "PATCH",
      body: {
        avatar_id: avatarId,
        expected_version: Math.max(version, answered, latestVersion()),
      },
    });
    setSubmitting(null);
    if (result.ok) {
      setAnswered(result.data.version);
      noteVersion(result.data.version);
      generation.current += 1;
      if (action === "save") {
        replaceLocal(upload === null ? null : URL.createObjectURL(upload.file));
        setWaitingSince(clock());
        show(<Alert variant="success" title={t("profile.avatar.savedPending")} live />);
      } else {
        replaceLocal(null);
        setWaitingSince(null);
        show(<Alert variant="success" title={t("profile.avatar.removed")} live />);
      }
      setUpload(null);
      router.refresh();
      return;
    }
    if (result.code === "STATE_CONFLICT") {
      show(
        <Alert variant="warning" title={t("profile.avatar.conflict")} live>
          <p>
            <a href={routes.account.profile}>{t("account.profile.conflict.reload")}</a>
          </p>
        </Alert>,
      );
    } else if (result.code === "MEDIA_INVALID") {
      show(<Alert variant="danger" title={t("profile.avatar.invalid")} live />);
    } else if (result.code === "MEDIA_NOT_READY") {
      show(<Alert variant="warning" title={t("profile.avatar.notReady")} live />);
    } else {
      showFailure(result);
    }
  }

  function showFailure(failure: ApiFailure): void {
    show(
      failure.code === "RATE_LIMITED" && failure.retryAfter !== null ? (
        <Alert variant="danger" title={t("profile.avatar.failed")} live>
          <p>{t("profile.avatar.rateLimited", { wait: formatWait(failure.retryAfter) })}</p>
        </Alert>
      ) : (
        <FailureAlert title={t("profile.avatar.failed")} failure={failure} />
      ),
    );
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
      <div className={styles.avatarCurrent}>
        <Avatar name={name} image={avatar} size="lg" decorative localSrc={localSrc} />
        <p className={styles.avatarLabel}>{t("profile.avatar.current")}</p>
      </div>
      <form className={styles.form} method="post" noValidate onSubmit={onSave}>
        <div>
          <FilePicker
            id={INPUT_ID}
            label={t("media.picker.label")}
            icon={<ImagePlus size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />}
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
            {hydrated ? null : t("ui.loading")}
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
        {upload !== null && (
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
        )}
      </form>
      {(avatar !== null || pending || localSrc !== null) && upload === null && (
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
