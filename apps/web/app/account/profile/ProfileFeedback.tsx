"use client";

// Owner review 2 of m2 (item 4a, «شرح واحد»): one place for the page's message, shared by the
// avatar form and the profile form. Each new message replaces the one before, so the page never
// shows two at once. A message that answers the member's own action takes the focus; one that
// comes by itself (the avatar's public copies are ready, or late) is announced without moving it.
// Task 7.1 (owner item 10): the two forms also share the newest profile version either one got
// back, so a name saved right after the avatar (before router.refresh lands) is not refused as
// stale (STATE_CONFLICT on API016's expected_version).
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@souq/i18n";
import { Alert } from "../../../components/ui/Alert";
import styles from "./profile.module.css";

interface Feedback {
  readonly node: ReactNode;
  readonly focus: boolean;
  readonly id: number;
}

interface FeedbackApi {
  /** Replaces the page's message (null clears it). */
  readonly show: (node: ReactNode | null, options?: { focus?: boolean }) => void;
  /** The newest profile version a save on this page returned (0 before any). */
  readonly latestVersion: () => number;
  /** Records the version a save returned. */
  readonly noteVersion: (version: number) => void;
}

const FeedbackContext = createContext<FeedbackApi>({
  show: () => undefined,
  latestVersion: () => 0,
  noteVersion: () => undefined,
});

export function useProfileFeedback(): FeedbackApi {
  return useContext(FeedbackContext);
}

interface ProviderProps {
  /** The page opened while the avatar's public copies were still being made (DEC88). */
  readonly avatarPending: boolean;
  readonly children: ReactNode;
}

export function ProfileFeedbackProvider({ avatarPending, children }: ProviderProps) {
  const [feedback, setFeedback] = useState<Feedback | null>(() =>
    avatarPending
      ? {
          node: <Alert variant="info" title={t("profile.avatar.pending")} live />,
          focus: false,
          id: 0,
        }
      : null,
  );
  const next = useRef(1);
  const version = useRef(0);
  const slot = useRef<HTMLDivElement>(null);
  const [api] = useState<FeedbackApi>(() => ({
    show: (node, options) => {
      const id = next.current;
      next.current += 1;
      setFeedback(node === null ? null : { node, focus: options?.focus ?? true, id });
    },
    latestVersion: () => version.current,
    noteVersion: (value) => {
      version.current = Math.max(version.current, value);
    },
  }));

  useEffect(() => {
    if (feedback?.focus === true) slot.current?.focus();
  }, [feedback]);

  return (
    <FeedbackContext value={api}>
      {feedback !== null && (
        <div
          ref={slot}
          key={feedback.id}
          tabIndex={-1}
          className={styles.feedback}
          data-profile-feedback=""
        >
          {feedback.node}
        </div>
      )}
      {children}
    </FeedbackContext>
  );
}
