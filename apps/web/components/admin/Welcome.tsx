"use client";
// Task m3 (DEC117 c): who the staff member is here and what the role does, once: closing it is
// remembered in this browser (lib/admin/welcome.ts), and «صلاحياتك» stays in the shortcuts.
import { X } from "lucide-react";
import { useState } from "react";
import { t } from "@souq/i18n";
import { welcomeClosedCookie } from "../../lib/admin/welcome";
import { routes } from "../../lib/routes";
import { IconButton } from "../ui/Button";
import styles from "./admin.module.css";

function rememberClosed(): void {
  document.cookie = welcomeClosedCookie(window.location.protocol === "https:");
}

export function Welcome({ role }: { role: "owner" | "moderator" }) {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  return (
    <div className={styles.welcome} data-admin-welcome="">
      <p>
        <strong>{t("admin.home.welcome.role", { role: t(`admin.roles.${role}`) })}</strong>{" "}
        {t(`admin.home.welcome.${role}`)}{" "}
        <a href={routes.admin.permissions}>{t("admin.permissions.title")}</a>
      </p>
      <span className={styles.welcomeClose}>
        <IconButton
          label={t("admin.home.welcome.close")}
          size="sm"
          icon={<X size={18} aria-hidden="true" focusable="false" />}
          onClick={() => {
            rememberClosed();
            setClosed(true);
          }}
        />
      </span>
    </div>
  );
}
