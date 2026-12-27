// Task 4.2 (FR16, item 13): where a member is in a multi-step form. The progress is said in text
// («الخطوة 2 من 4») and each step's state too («مكتملة», «الخطوة الحالية»), never by color alone;
// the current step has aria-current="step". The steps are not links: a form moves between them
// with its own buttons, so a step is never skipped.
import { Check } from "lucide-react";
import { formatNumber, t } from "@souq/i18n";
import { cx } from "../../lib/cx";
import styles from "./Stepper.module.css";

interface StepperProps {
  /** The accessible name of the list, e.g. «خطوات النشر». */
  label: string;
  steps: readonly string[];
  /** 1-based. */
  current: number;
  /** Task m3: the chips alone, one row, a check mark on a finished step; the progress is read only. */
  chipsOnly?: boolean;
}

export function Stepper({ label, steps, current, chipsOnly = false }: StepperProps) {
  return (
    <nav className={styles.stepper} aria-label={label}>
      <p className={chipsOnly ? "visually-hidden" : styles.progress}>
        {t("ui.stepper.progress", {
          current: formatNumber(current),
          total: formatNumber(steps.length),
        })}
      </p>
      <ol className={styles.list}>
        {steps.map((step, index) => {
          const position = index + 1;
          const state = position < current ? "done" : position === current ? "current" : "next";
          return (
            <li
              key={step}
              className={cx(styles.step, styles[state])}
              aria-current={state === "current" ? "step" : undefined}
            >
              <span className={styles.number} aria-hidden="true">
                {chipsOnly && state === "done" ? (
                  <Check size={16} focusable="false" />
                ) : (
                  formatNumber(position)
                )}
              </span>
              <span className={styles.label}>{step}</span>
              {state === "done" && <span className="visually-hidden">{t("ui.stepper.done")}</span>}
              {state === "current" && (
                <span className="visually-hidden">{t("ui.stepper.current")}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
