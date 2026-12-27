// Form fields: every control has a visible label, and hints and errors are linked with
// aria-describedby (WCAG 2.2 AA, chapter 02). Server-side validation stays the authority.
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { t } from "@souq/i18n";
import { AmountInput } from "./AmountInput";
import { Icon } from "./Icon";
import { cx } from "../../lib/cx";
import styles from "./Field.module.css";

interface FieldFrameProps {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  optional?: boolean | undefined;
  /** Task 4.3: false hides «(اختياري)» where every field is optional (the market filters). */
  optionalMark?: boolean | undefined;
  /** Task m3 (DEC117 h): a few muted words after the label, such as «(للإدارة فقط)». */
  note?: string | undefined;
  children: ReactNode;
}

export function describedBy(id: string, hint?: string, error?: string): string | undefined {
  const ids = [hint === undefined ? "" : `${id}-hint`, error === undefined ? "" : `${id}-error`];
  const joined = ids.filter(Boolean).join(" ");
  return joined === "" ? undefined : joined;
}

export function FieldFrame({
  id,
  label,
  hint,
  error,
  optional,
  optionalMark = true,
  note,
  children,
}: FieldFrameProps) {
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
        {optional === true && optionalMark && (
          <span className={styles.optional}> {t("ui.optional")}</span>
        )}
        {note !== undefined && <span className={styles.optional}> {note}</span>}
      </label>
      {hint !== undefined && (
        <p id={`${id}-hint`} className={styles.hint}>
          {hint}
        </p>
      )}
      {children}
      {error !== undefined && (
        <p id={`${id}-error`} className={styles.error}>
          <Icon name="error" size={18} />
          {error}
        </p>
      )}
    </div>
  );
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className" | "type">;

interface TextFieldProps extends InputProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  optionalMark?: boolean;
  type?: "text" | "email" | "password" | "search" | "tel" | "url";
  /**
   * The rule's limit. DEC103 (one explanation or none): no counter; the field stops at the limit
   * itself (maxLength). The browser counts UTF-16 units, never fewer than the server's code points,
   * so it stops at or before the server's limit; the server stays the authority.
   */
  maxChars?: number;
}

export function TextField({
  id,
  label,
  hint,
  error,
  optional,
  optionalMark,
  type = "text",
  maxChars,
  ...rest
}: TextFieldProps) {
  return (
    <FieldFrame
      id={id}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      optionalMark={optionalMark}
    >
      <input
        {...rest}
        id={id}
        type={type}
        className={styles.control}
        maxLength={maxChars}
        required={optional !== true}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(id, hint, error)}
      />
    </FieldFrame>
  );
}

/**
 * An amount in riyals. Accepts Western and Arabic-Indic digits (DEC50); the server converts them
 * with parseAmount from @souq/domain. DEC98: whole riyals, digits only: AmountInput blocks any other
 * typed or pasted character, and the server refuses a fraction (never rounded).
 */
export function AmountField({
  id,
  label,
  hint,
  error,
  optional,
  ...rest
}: Omit<TextFieldProps, "type">) {
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error} optional={optional}>
      <AmountInput
        {...rest}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        dir="ltr"
        className={cx(styles.control, styles.amount)}
        required={optional !== true}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(id, hint, error)}
      />
    </FieldFrame>
  );
}

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "id" | "className"> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  optionalMark?: boolean;
  /** The first, empty option, e.g. "اختر الفئة". */
  placeholder: string;
  options: readonly { value: string; label: string }[];
}

export function Select({
  id,
  label,
  hint,
  error,
  optional,
  optionalMark,
  placeholder,
  options,
  ...rest
}: SelectProps) {
  return (
    <FieldFrame
      id={id}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      optionalMark={optionalMark}
    >
      <select
        {...rest}
        id={id}
        className={styles.control}
        required={optional !== true}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(id, hint, error)}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldFrame>
  );
}

interface CheckboxProps extends Omit<InputProps, "children"> {
  id: string;
  label: string;
  /** Task 3.2: a field error under the box, linked with aria-describedby. */
  error?: string;
  /** Task 3.2: content under the label, such as a link to the policy being accepted. */
  extra?: ReactNode;
}

export function Checkbox({ id, label, error, extra, ...rest }: CheckboxProps) {
  const box = (
    <div className={styles.choice}>
      <input
        {...rest}
        id={id}
        type="checkbox"
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
      />
      <label htmlFor={id}>{label}</label>
    </div>
  );
  if (error === undefined && extra === undefined) return box;
  return (
    <div className={styles.choiceField}>
      {box}
      {extra !== undefined && <p className={styles.choiceExtra}>{extra}</p>}
      {error !== undefined && (
        <p id={`${id}-error`} className={styles.error}>
          <Icon name="error" size={18} />
          {error}
        </p>
      )}
    </div>
  );
}

interface RadioGroupProps {
  name: string;
  legend: string;
  options: readonly { value: string; label: string }[];
  defaultValue?: string;
}

export function RadioGroup({ name, legend, options, defaultValue }: RadioGroupProps) {
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.legend}>{legend}</legend>
      {options.map((option) => {
        const id = `${name}-${option.value}`;
        return (
          <div key={option.value} className={styles.choice}>
            <input
              id={id}
              type="radio"
              name={name}
              value={option.value}
              defaultChecked={option.value === defaultValue}
            />
            <label htmlFor={id}>{option.label}</label>
          </div>
        );
      })}
    </fieldset>
  );
}
