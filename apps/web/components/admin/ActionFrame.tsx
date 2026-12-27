"use client";
// Tasks 7.3 and 7.4 (DEC112 c, DEC114 l and n): what the decision on a case and the action on an
// account share. The frame: a side panel from 80rem (1440); below it a fixed bar whose button
// opens the same form in a dialog (portaled to body; a sheet at the bottom of a phone, DEC117) with
// a footer that stays shown. The
// password step (REAUTH_REQUIRED, DEC38): the action runs again by itself after it, and «إلغاء»
// goes back to the form with everything typed in it.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "@souq/i18n";
import { useHydrated } from "../../lib/client/use-hydrated";
import { cx } from "../../lib/cx";
import { ReauthForm } from "../account/ReauthForm";
import reportStyles from "../reports/reports.module.css";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import dialogStyles from "../ui/Dialog.module.css";
import styles from "./reports/reports.module.css";

const WIDE = "(min-width: 80rem)";

function subscribeWide(change: () => void): () => void {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", change);
  return () => {
    query.removeEventListener("change", change);
  };
}

/** 1440: the side panel; before hydration and below 80rem: the bar and the dialog. */
function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

export function adminReasonError(code: string): string {
  return code === "too_long" ? t("admin.reasonTooLong") : t("admin.reasonRequired");
}

/** Scrolls to a refused field (its whole group) and focuses it. */
export function focusField(id: string): void {
  requestAnimationFrame(() => {
    const target = document.getElementById(id);
    if (!(target instanceof HTMLElement)) return;
    (target.closest("fieldset") ?? target).scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
  });
}

export interface FrameControls {
  inDialog: boolean;
  onDone: () => void;
  onCancel: () => void;
}

interface ActionFrameProps {
  /** False hides the form and keeps the success message (a closed case). */
  open: boolean;
  /** The bar's button and the dialog's title. */
  label: string;
  /** The side panel's title, when it is not the label. */
  panelTitle?: string;
  doneText: string;
  children: (controls: FrameControls) => ReactNode;
}

export function ActionFrame({
  open,
  label,
  panelTitle = label,
  doneText,
  children,
}: ActionFrameProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const wide = useWide();
  const [done, setDone] = useState(0);
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (done > 0) feedback.current?.focus();
  }, [done]);

  const form = open
    ? children({
        inDialog: !wide,
        onDone: () => {
          setDone((count) => count + 1);
          dialog?.close();
          router.refresh();
        },
        onCancel: () => dialog?.close(),
      })
    : null;

  return (
    <>
      <div ref={feedback} tabIndex={-1} className={styles.feedback}>
        {done > 0 && (
          <Alert variant="success" title={t("ui.alert.success")} live>
            {doneText}
          </Alert>
        )}
      </div>
      {open && wide && (
        <section className={styles.panel} aria-labelledby="decision-panel" data-decision-panel="">
          <h2 id="decision-panel">{panelTitle}</h2>
          {form}
        </section>
      )}
      {open && !wide && (
        <div className={styles.decideBar} data-decide-bar="">
          <Button
            variant="primary"
            fullWidth
            preparing={!hydrated || dialog === null}
            aria-haspopup="dialog"
            size="lg"
            onClick={() => {
              dialog?.showModal();
              // The title, so no choice looks chosen by the focus ring (DEC114 n).
              dialog?.querySelector("h2")?.focus();
            }}
            data-decide-open=""
          >
            {label}
          </Button>
        </div>
      )}
      {open &&
        !wide &&
        hydrated &&
        createPortal(
          <dialog
            ref={setDialog}
            className={cx(dialogStyles.dialog, reportStyles.dialog, styles.sheetDialog)}
            aria-labelledby="decision-title"
            data-decision-dialog=""
          >
            <h2
              id="decision-title"
              tabIndex={-1}
              className={cx(dialogStyles.title, reportStyles.head)}
            >
              {label}
            </h2>
            {form}
          </dialog>,
          document.body,
        )}
    </>
  );
}

/** The password step inside the form's place, with «إلغاء» (DEC114 l). */
export function ReauthStep({
  siteKey,
  inDialog,
  onDone,
  onCancel,
}: {
  siteKey: string;
  inDialog: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  return (
    <div className={cx(styles.decisionForm, inDialog && reportStyles.sheet)} data-reauth-step="">
      <div className={cx(styles.decisionFields, inDialog && reportStyles.scroll)}>
        <p className={styles.muted}>{t("admin.reauth.needed")}</p>
        <ReauthForm
          siteKey={siteKey}
          expired
          onDone={onDone}
          onCancel={onCancel}
          cancelLabel={t("admin.reauth.cancel")}
        />
      </div>
    </div>
  );
}
