"use client";

// Task 5.3 (FR69, DEC21, DEC91): the images of the message being written, up to three, each
// through lib/client/upload.ts (task 4.1) as a chat image of this conversation, two at a time.
//  - Removing one before sending deletes the upload (API040). Sending takes the ready ids in
//    order and clears the list without deleting them: they belong to the message from then on.
//  - Nothing is kept in browser storage: a reload drops the list, and the uploads are deleted after
//    24 hours (RET01).
import { MESSAGE_MAX_IMAGES } from "@souq/domain";
import { useCallback, useRef, useState } from "react";
import {
  followUpload,
  recheckable,
  removeUpload,
  uploadImage,
  type UploadState,
} from "../../lib/client/upload";

export interface ChatImageItem {
  readonly key: number;
  /** null only in the /dev/ui gallery (no file, no retry). */
  readonly file: File | null;
  readonly fileName: string;
  readonly state: UploadState;
  readonly removing: boolean;
  /**
   * Owner review 2 of m2 (item 1): the chosen file's own picture for the 64px thumbnail, a
   * blob: URL of this tab (never uploaded or kept). Freed when the image is removed or sent; null
   * in the /dev/ui gallery.
   */
  readonly localUrl: string | null;
}

/** The /dev/ui gallery's images: plain data a server page can pass. */
export interface PreviewImage {
  readonly fileName: string;
  readonly state: UploadState;
}

export interface ChatImages {
  readonly items: readonly ChatImageItem[];
  /** Adds files up to three; returns how many were accepted. */
  readonly add: (files: readonly File[]) => number;
  readonly retry: (item: ChatImageItem) => void;
  readonly remove: (item: ChatImageItem) => Promise<void>;
  /** Empties the list without deleting the uploads (they were sent). */
  readonly clear: () => void;
  /** DEC103: how many of the last choice were kept when more than three were chosen, or null. */
  readonly trimmed: number | null;
  readonly setTrimmed: (value: number | null) => void;
}

const CHECKING: UploadState = {
  phase: "checking",
  uploadId: null,
  reason: null,
  failure: null,
  retryAfter: null,
  previewUrl: null,
};

const PARALLEL = 2;

interface Queue {
  active: number;
  waiting: (() => Promise<void>)[];
}

function pump(queue: Queue): void {
  while (queue.active < PARALLEL && queue.waiting.length > 0) {
    const task = queue.waiting.shift();
    if (task === undefined) break;
    queue.active += 1;
    void task().finally(() => {
      queue.active -= 1;
      pump(queue);
    });
  }
}

function file(item: { readonly file: File }): File {
  return item.file;
}

/** The upload ids when every image is ready, else null (still working, refused or failed). */
export function readyIds(items: readonly ChatImageItem[]): string[] | null {
  const ids: string[] = [];
  for (const item of items) {
    if (item.state.phase !== "ready" || item.state.uploadId === null) return null;
    ids.push(item.state.uploadId);
  }
  return ids;
}

/** Whether an image is still on its way (checking, uploading or processing). */
export function imagesBusy(items: readonly ChatImageItem[]): boolean {
  return items.some((item) => ["checking", "uploading", "processing"].includes(item.state.phase));
}

export function useChatImages(conversationId: string, initial: readonly PreviewImage[] = []) {
  const [items, setItems] = useState<readonly ChatImageItem[]>(() =>
    initial.map((image, key) => ({ key, file: null, ...image, removing: false, localUrl: null })),
  );
  const [trimmed, setTrimmed] = useState<number | null>(null);
  const count = useRef(initial.length);
  const nextKey = useRef(initial.length);
  const queue = useRef<Queue>({ active: 0, waiting: [] });

  const update = useCallback((key: number, change: Partial<ChatImageItem>) => {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );
  }, []);

  const start = useCallback(
    (key: number, file: File) => {
      queue.current.waiting.push(async () => {
        await uploadImage(file, { purpose: "chat", contextId: conversationId }, (state) => {
          update(key, { state });
        });
      });
      pump(queue.current);
    },
    [conversationId, update],
  );

  const add = useCallback(
    (files: readonly File[]): number => {
      const accepted = files.slice(0, Math.max(MESSAGE_MAX_IMAGES - count.current, 0));
      const added = accepted.map((file) => {
        const key = nextKey.current;
        nextKey.current += 1;
        return {
          key,
          file,
          fileName: file.name,
          state: CHECKING,
          removing: false,
          localUrl: URL.createObjectURL(file),
        };
      });
      count.current += added.length;
      setItems((current) => [...current, ...added]);
      for (const item of added) start(item.key, file(item));
      return accepted.length;
    },
    [start],
  );

  const retry = useCallback(
    (item: ChatImageItem) => {
      // Item ل (task m1): a slow upload is asked again (API039), not sent again.
      if (recheckable(item.state)) {
        void followUpload(item.state.uploadId, (state) => {
          update(item.key, { state });
        });
        return;
      }
      if (item.file === null) return;
      const chosen = item.file;
      void (async () => {
        if (item.state.uploadId !== null) await removeUpload(item.state.uploadId);
        update(item.key, { state: CHECKING });
        start(item.key, chosen);
      })();
    },
    [start, update],
  );

  const remove = useCallback(
    async (item: ChatImageItem) => {
      const id = item.state.uploadId;
      if (id !== null && item.state.phase !== "expired") {
        update(item.key, { removing: true });
        const removed = await removeUpload(id);
        if (!removed && item.state.phase === "ready") {
          update(item.key, { removing: false });
          return;
        }
      }
      count.current -= 1;
      if (item.localUrl !== null) URL.revokeObjectURL(item.localUrl);
      setItems((current) => current.filter((other) => other.key !== item.key));
    },
    [update],
  );

  // The blob: URLs are freed here and in remove, not on unmount: React's development double mount
  // would free them while the list still shows them. A page left with images chosen keeps at most
  // three until the tab's document goes.
  const clear = useCallback(() => {
    count.current = 0;
    setItems((current) => {
      for (const item of current) if (item.localUrl !== null) URL.revokeObjectURL(item.localUrl);
      return [];
    });
    setTrimmed(null);
  }, []);

  const images: ChatImages = { items, add, retry, remove, clear, trimmed, setTrimmed };
  return images;
}
