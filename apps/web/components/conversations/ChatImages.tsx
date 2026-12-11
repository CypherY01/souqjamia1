"use client";

// Task 5.3 (FR69, BR26, DEC21, DEC91, plan/screens.md): chat images.
//  - ChatImagePicker: the writing box's images, up to three, each with its upload state
//    (UploadStatus). The file input waits for React (task 4.0), as uploading needs JavaScript.
//  - MessageImages: a message's images from the server's 60-second w600 links (DEC91 b), loaded
//    at once (no lazy loading), so they show without JavaScript too. Pressing one asks API041 for
//    a 60-second w1200 link and opens it in a dialog. A thumbnail whose link fails asks API041 once,
//    then says «الصورة غير متاحة». No link is kept anywhere but this page.
import { IMAGE_MIME_TYPES, MESSAGE_MAX_IMAGES } from "@souq/domain";
import { formatNumber, t } from "@souq/i18n";
import { useRef, useState } from "react";
import { api } from "../../lib/client/api";
import { recheckable } from "../../lib/client/upload";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { Attachment } from "../../lib/conversations/messages";
import { routes } from "../../lib/routes";
import { UploadStatus } from "../media/UploadStatus";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import type { ChatImages } from "./useChatImages";
import styles from "./conversations.module.css";
import dialogStyles from "../ui/Dialog.module.css";

export const CHAT_IMAGES_INPUT_ID = "message-images";

interface ChatImagePickerProps {
  images: ChatImages;
  /** The /dev/ui gallery: the input stays disabled and the buttons do nothing. */
  preview?: boolean;
}

export function ChatImagePicker({ images, preview = false }: ChatImagePickerProps) {
  const hydrated = useHydrated();
  const [trimmed, setTrimmed] = useState<number | null>(null);
  const count = images.items.length;
  const full = count >= MESSAGE_MAX_IMAGES;
  const max = formatNumber(MESSAGE_MAX_IMAGES);
  const hintId = `${CHAT_IMAGES_INPUT_ID}-hint`;
  const countId = `${CHAT_IMAGES_INPUT_ID}-count`;
  return (
    <div className={styles.imagePicker}>
      <label className={styles.imagePickerLabel} htmlFor={CHAT_IMAGES_INPUT_ID}>
        {t("conversations.messages.images.label")}
      </label>
      <p id={hintId} className={styles.muted}>
        {hydrated ? t("conversations.messages.images.hint", { max }) : t("ui.loading")}
      </p>
      <input
        id={CHAT_IMAGES_INPUT_ID}
        className={styles.fileInput}
        type="file"
        accept={IMAGE_MIME_TYPES.join(",")}
        multiple
        disabled={!hydrated || full || preview}
        aria-describedby={`${hintId} ${countId}`}
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          const accepted = images.add(files);
          setTrimmed(accepted < files.length ? accepted : null);
          event.currentTarget.value = "";
        }}
      />
      <p id={countId} className={styles.muted}>
        {full
          ? t("conversations.messages.images.full", { max })
          : t("conversations.messages.images.count", { count: formatNumber(count), max })}
      </p>
      {trimmed !== null && (
        <Alert
          variant="warning"
          title={t("conversations.messages.images.trimmed", {
            count: formatNumber(trimmed),
            max,
          })}
          live
        />
      )}
      {count > 0 && (
        <ul className={styles.imageUploads}>
          {images.items.map((item) => (
            <li key={item.key}>
              <UploadStatus
                state={item.state}
                fileName={item.fileName}
                purpose="chat"
                removing={item.removing}
                preview={preview}
                onRetry={
                  item.file === null && !recheckable(item.state)
                    ? undefined
                    : () => {
                        images.retry(item);
                      }
                }
                onRemove={() => {
                  void images.remove(item);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface MessageImagesProps {
  conversationId: string;
  attachments: readonly Attachment[];
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}

export function MessageImages({
  conversationId,
  attachments,
  preview = false,
}: MessageImagesProps) {
  const total = formatNumber(attachments.length);
  return (
    <ul className={styles.messageImages}>
      {attachments.map((attachment) => (
        <li key={attachment.media_id}>
          <MessageImage
            conversationId={conversationId}
            attachment={attachment}
            n={formatNumber(attachment.position)}
            total={total}
            preview={preview}
          />
        </li>
      ))}
    </ul>
  );
}

interface MessageImageProps {
  conversationId: string;
  attachment: Attachment;
  n: string;
  total: string;
  preview: boolean;
}

async function largeLink(conversationId: string, mediaId: string): Promise<string | null> {
  const result = await api.request<{ url: string }>(routes.api.mediaAccess(mediaId), {
    body: { conversation_id: conversationId },
  });
  return result.ok ? result.data.url : null;
}

function MessageImage({ conversationId, attachment, n, total, preview }: MessageImageProps) {
  const hydrated = useHydrated();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [src, setSrc] = useState<string | null>(attachment.preview?.url ?? null);
  const [retried, setRetried] = useState(false);
  const [large, setLarge] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const alt = t("conversations.messages.images.alt", { n, total });

  // A link that no longer loads (it lives 60 seconds) is asked again once, through API041.
  async function reload() {
    if (retried || preview) {
      setSrc(null);
      return;
    }
    setRetried(true);
    setSrc(await largeLink(conversationId, attachment.media_id));
  }

  async function open() {
    if (preview || opening) return;
    setOpening(true);
    setProblem(null);
    const url = await largeLink(conversationId, attachment.media_id);
    setOpening(false);
    if (url === null) {
      setProblem(t("conversations.messages.images.openFailed"));
      return;
    }
    setLarge(url);
    dialogRef.current?.showModal();
  }

  if (src === null) {
    return (
      <p className={styles.imageUnavailable}>{t("conversations.messages.images.unavailable")}</p>
    );
  }
  return (
    <>
      <button
        type="button"
        className={styles.imageButton}
        aria-haspopup="dialog"
        aria-label={t("conversations.messages.images.open", { n, total })}
        aria-busy={opening}
        disabled={!hydrated || preview}
        onClick={() => void open()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className={styles.messageImage}
          src={src}
          alt={alt}
          width={300}
          height={225}
          loading="eager"
          referrerPolicy="no-referrer"
          onError={() => void reload()}
        />
      </button>
      {opening && <p className={styles.muted}>{t("conversations.messages.images.opening")}</p>}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
      <dialog
        ref={dialogRef}
        className={dialogStyles.dialog}
        aria-label={t("conversations.messages.images.dialogTitle", { n, total })}
        onClose={() => {
          setLarge(null);
        }}
      >
        {large !== null && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.largeImage} src={large} alt={alt} referrerPolicy="no-referrer" />
        )}
        <div className={dialogStyles.actions}>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              dialogRef.current?.close();
            }}
          >
            {t("conversations.messages.images.close")}
          </Button>
        </div>
      </dialog>
    </>
  );
}
