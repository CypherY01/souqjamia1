"use client";
// Task 7.3 (SEC09, DEC110 t, DEC112 y): one evidence image. Never loaded by itself: each opening is
// audited (report.evidence_viewed), so the reviewer presses «افتح الصورة n» and API041 with the
// case's report_id (task 7.5: the hidden listing's listing_id) gives a 60-second link, shown in place. A refusal says so with a retry.
import { useState } from "react";
import { t } from "@souq/i18n";
import { api } from "../../../lib/client/api";
import { useHydrated } from "../../../lib/client/use-hydrated";
import { routes } from "../../../lib/routes";
import { Button } from "../../ui/Button";
import styles from "./reports.module.css";

export function EvidenceImage({
  access,
  mediaId,
  n,
  preview = false,
}: {
  /** What gives access to it (API041). */
  access: { report_id: string } | { listing_id: string };
  mediaId: string;
  n: number;
  /** The /dev/ui gallery: no request. */
  preview?: boolean;
}) {
  const hydrated = useHydrated();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function open(): Promise<void> {
    if (busy || preview) return;
    setBusy(true);
    setFailed(false);
    const result = await api.request<{ url: string }>(routes.api.mediaAccess(mediaId), {
      body: access,
    });
    setBusy(false);
    if (result.ok) setUrl(result.data.url);
    else setFailed(true);
  }

  if (url !== null) {
    return (
      <a className={styles.evidenceShot} href={url} target="_blank" rel="noopener noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={t("admin.case.evidence.image", { n: String(n) })} />
      </a>
    );
  }
  return (
    <span className={styles.evidenceButton}>
      <Button
        variant="secondary"
        size="sm"
        preparing={!hydrated}
        loading={busy}
        loadingLabel={t("admin.case.evidence.opening")}
        onClick={() => void open()}
        data-evidence-image={mediaId}
      >
        {t("admin.case.evidence.openImage", { n: String(n) })}
      </Button>
      {failed && (
        <span className={styles.problem} role="alert">
          {t("admin.case.evidence.imageError")}
        </span>
      )}
    </span>
  );
}
