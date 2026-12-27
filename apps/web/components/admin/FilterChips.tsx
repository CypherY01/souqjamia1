// Task m3 (DEC117 h): one row of filters as links (they work without JavaScript); on a narrow
// width the row scrolls sideways.
import { cx } from "../../lib/cx";
import wantedStyles from "../wanted/wanted.module.css";
import styles from "./admin.module.css";

export interface FilterChip {
  key: string;
  label: string;
  href: string;
  current: boolean;
}

export function FilterChips({ label, items }: { label: string; items: readonly FilterChip[] }) {
  return (
    <nav aria-label={label} className={styles.chipsNav}>
      <ul className={styles.chips}>
        {items.map((item) => (
          <li key={item.key}>
            <a
              className={cx(wantedStyles.tab, styles.chip)}
              href={item.href}
              aria-current={item.current ? "page" : undefined}
            >
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
