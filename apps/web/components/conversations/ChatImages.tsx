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
import { ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../../lib/client/api";
import { recheckable } from "../../lib/client/upload";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { Attachment } from "../../lib/conversations/messages";
import { routes } from "../../lib/routes";
import { UploadStatus } from "../media/UploadStatus";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { FilePicker } from "../ui/FilePicker";
import type { ChatImages } from "./useChatImages";
import styles from "./conversations.module.css";
import dialogStyles from "../ui/Dialog.module.css";

export const CHAT_IMAGES_INPUT_ID = "message-images";

interface ChatImagePickerProps {
  images: ChatImages;
  /** The /dev/ui gallery: the input stays disabled and the buttons do nothing. */
  preview?: boolean;
}

/**
 * DEC103 (task m2): the image button beside the writing box (FilePicker, an icon only; its name
 * says how many images a message takes). The file input waits for React (task 4.0).
 */
export function ChatImageButton({ images, preview = false }: ChatImagePickerProps) {
  const hydrated = useHydrated();
  const full = images.items.length >= MESSAGE_MAX_IMAGES;
  return (
    <FilePicker
      id={CHAT_IMAGES_INPUT_ID}
      look="icon"
      label={t("conversations.messages.images.add", { max: formatNumber(MESSAGE_MAX_IMAGES) })}
      icon={<ImagePlus size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />}
      accept={IMAGE_MIME_TYPES.join(",")}
      multiple
      disabled={!hydrated || full || preview}
      onChange={(event) => {
        const files = [...(event.currentTarget.files ?? [])];
        const accepted = images.add(files);
        images.setTrimmed(accepted < files.length ? accepted : null);
        event.currentTarget.value = "";
      }}
    />
  );
}

/**
 * The chosen images above the box, each with its upload state (UploadStatus), «3 من 3» when full,
 * and a notice when more than three were chosen. Nothing while there is no image (DEC103: the
 * rules are in the button's name and in the error when one is broken).
 */
export function ChatImagePicker({ images, preview = false }: ChatImagePickerProps) {
  const count = images.items.length;
  const max = formatNumber(MESSAGE_MAX_IMAGES);
  if (count === 0 && images.trimmed === null) return null;
  return (
    <div className={styles.imagePicker}>
      {images.trimmed !== null && (
        <Alert
          variant="warning"
          title={t("conversations.messages.images.trimmed", {
            count: formatNumber(images.trimmed),
            max,
          })}
          live
        />
      )}
      {count > 0 && (
        <>
          <p className={styles.muted}>
            {t("conversations.messages.images.count", { count: formatNumber(count), max })}
            {t("ui.dot")}
            {t("conversations.messages.images.private")}
          </p>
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
        </>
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
