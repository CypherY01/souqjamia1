// Task m3 (DEC117): the panel's member search (API087's q): the button inside the field. A GET
// form, so it works without JavaScript and the search is in the address.
import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import fieldStyles from "../ui/Field.module.css";
import { Icon } from "../ui/Icon";
import styles from "./admin.module.css";

interface SearchFieldProps {
  id: string;
  action: string;
  label: string;
  placeholder: string;
  submitLabel: string;
  value: string;
  error?: string | undefined;
  /** Hidden fields the search keeps, such as the state filter. */
  children?: ReactNode;
}

export function SearchField({
  id,
  action,
  label,
  placeholder,
  submitLabel,
  value,
  error,
  children,
}: SearchFieldProps) {
  return (
    <form role="search" action={action} method="get" className={styles.search}>
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <div className={styles.searchBox}>
        <input
          id={id}
          name="q"
          type="search"
          className={cx(fieldStyles.control, styles.searchInput)}
          placeholder={placeholder}
          defaultValue={value}
          maxLength={400}
          autoComplete="off"
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={error === undefined ? undefined : `${id}-error`}
        />
        <button type="submit" className={styles.searchButton} aria-label={submitLabel}>
          <Search size={20} aria-hidden="true" focusable="false" />
        </button>
      </div>
      {error !== undefined && (
        <p id={`${id}-error`} className={fieldStyles.error}>
          <Icon name="error" size={18} />
          {error}
        </p>
      )}
      {children}
    </form>
  );
}
