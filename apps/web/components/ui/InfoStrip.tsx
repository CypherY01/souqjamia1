// DEC103 (task m2): a thin one-line strip instead of a large box for a fact about the page
// («هذا إعلانك», «محادثة جديدة»), with room for small actions at its end. An icon and words,
// never color alone. A real warning stays an Alert.
import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import styles from "./InfoStrip.module.css";

interface InfoStripProps {
  icon?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  tone?: "neutral" | "green";
}

export function InfoStrip({ icon, children, actions, tone = "neutral" }: InfoStripProps) {
  return (
    <div className={cx(styles.strip, styles[tone])}>
      {icon !== undefined && <span className={styles.icon}>{icon}</span>}
      <p className={styles.text}>{children}</p>
      {actions !== undefined && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
