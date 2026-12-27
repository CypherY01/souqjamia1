"use client";
// Task m3 (DEC117 h): the staff's own reason: two lines that grow with the text, and two or three
// ready examples under it. A press writes the example in the field, where it can be edited; what
// the staff typed is never replaced, the example goes after it.
import { ADMIN_REASON_MAX } from "@souq/domain";
import { t } from "@souq/i18n";
import { TextArea } from "../ui/TextArea";
import { withExample } from "./examples";
import styles from "./admin.module.css";

interface ReasonFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  examples: readonly string[];
  error?: string | undefined;
}

export function ReasonField({ id, label, value, onChange, examples, error }: ReasonFieldProps) {
  return (
    <div className={styles.reason}>
      <TextArea
        id={id}
        name="reason"
        label={label}
        note={t("admin.reasonNote")}
        maxChars={ADMIN_REASON_MAX}
        rows={2}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        error={error}
      />
      <div className={styles.examples} role="group" aria-label={t("admin.examples.label")}>
        {examples.map((example) => (
          <button
            key={example}
            type="button"
            onClick={() => {
              onChange(withExample(value, example, examples));
              document.getElementById(id)?.focus();
            }}
          >
            {example}
          </button>
        ))}
      </div>
    </div>
  );
}
