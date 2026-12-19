"use client";

// DEC105 e and f: «تواصل عبر واتساب» for the buyer, in the conversation's head beside the seller's
// name. The page never holds the number: a press asks API123, which checks every condition again
// (DEC105 c) and answers the wa.me link, opened in a new tab. The tab is opened at the press itself
// (a browser blocks a window opened after an await) and closed again on a refusal. Disabled until
// React hydrates (task 4.0). WhatsAppPreview is the same look in «حسابي», not a control.
// Owner review of task wa (item 1): the head is one line on a phone, so the button is the logo
// alone below 24rem, the logo with «واتساب» up to 48rem, and the full text from there; its
// accessible name is always the full text, which contains the short one (WCAG 2.5.3).
import { useState } from "react";
import { t } from "@souq/i18n";
import { api } from "../../lib/client/api";
import { cx } from "../../lib/cx";
import { useHydrated } from "../../lib/client/use-hydrated";
import { routes } from "../../lib/routes";
import { WhatsAppIcon } from "./WhatsAppIcon";
import styles from "./whatsapp.module.css";

export function WhatsAppButton({ conversationId }: { conversationId: string }) {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function open(): Promise<void> {
    setBusy(true);
    setFailed(false);
    const tab = window.open("", "_blank");
    if (tab !== null) tab.opener = null;
    const result = await api.request<{ url: string }>(
      routes.api.conversationWhatsApp(conversationId),
      { method: "POST" },
    );
    setBusy(false);
    if (result.ok) {
      if (tab === null) window.location.assign(result.data.url);
      else tab.location.href = result.data.url;
      return;
    }
    tab?.close();
    setFailed(true);
  }

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={cx(styles.button, styles.compact)}
        aria-label={busy ? t("whatsapp.opening") : t("whatsapp.button")}
        disabled={!hydrated || busy}
        aria-busy={!hydrated || busy ? true : undefined}
        data-whatsapp-button=""
        onClick={() => {
          void open();
        }}
      >
        <WhatsAppIcon />
        <span className={styles.short} aria-hidden="true">
          {t("whatsapp.buttonShort")}
        </span>
        <span className={styles.full} aria-hidden="true">
          {busy ? t("whatsapp.opening") : t("whatsapp.button")}
        </span>
      </button>
      {failed && (
        <p className={styles.error} role="alert">
          {t("whatsapp.unavailable")}
        </p>
      )}
    </div>
  );
}

/** DEC105 f: the button as the buyer sees it, for the preview in «حسابي». */
export function WhatsAppPreview() {
  return (
    <span className={cx(styles.button, styles.preview)}>
      <WhatsAppIcon />
      {t("whatsapp.button")}
    </span>
  );
}
