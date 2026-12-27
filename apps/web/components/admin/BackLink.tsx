// Task m3 (DEC117 a): the way back at the top of a case, a member, a content and the steps. In
// Arabic, back points to the right.
import { ArrowRight } from "lucide-react";
import styles from "./admin.module.css";

export function BackLink({ href, children }: { href: string; children: string }) {
  return (
    <a className={styles.back} href={href}>
      <ArrowRight size={16} aria-hidden="true" focusable="false" />
      {children}
    </a>
  );
}
