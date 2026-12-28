// Task 7.8: a link to a policy from a form that must keep what was typed, in a new tab.
import { t } from "@souq/i18n";

export function PolicyLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noopener">
      {label}
      <span className="visually-hidden"> {t("ui.newTab")}</span>
    </a>
  );
}
