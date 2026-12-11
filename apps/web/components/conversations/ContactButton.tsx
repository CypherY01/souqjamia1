"use client";
// Task 5.1 (FR29, UC10, DEC10): «تواصل» on a listing's page and a wanted request's page. The
// server page passes the capabilities of API032 or API043 (can_contact, disabled_reason).
//  - can_contact: a form (method="post") sent by JavaScript, POST /api/conversations (API051),
//    then the conversation's page. The same button on the same context always opens the same
//    conversation (FR29). Until React hydrates, SubmitButton is disabled (task 4.0).
//  - sign_in_required: a plain link to the login page that comes back here (works without
//    JavaScript).
//  - own_content: nothing; the page shows the owner's note.
//  - account_restricted, context_closed: the button disabled with the reason as text (never
//    color alone, chapter 02).
// A failure shows why: unavailable (NOT_FOUND), closed since (CONTEXT_CLOSED), RL06 with the wait,
// the account steps (EMAIL_NOT_CONFIRMED, TERMS_NOT_ACKNOWLEDGED), or a generic retry.
import { useRouter } from "next/navigation";
import { useState, type SubmitEvent } from "react";
import { stripBidiControls, type ContextType } from "@souq/domain";
import { formatWait, t } from "@souq/i18n";
import { api } from "../../lib/client/api";
import { routes } from "../../lib/routes";
import { Button, buttonClassName } from "../ui/Button";
import { SubmitButton } from "../ui/SubmitButton";
import styles from "./conversations.module.css";

export interface ContactButtonProps {
  contextType: ContextType;
  contextId: string;
  /** The context's title, for the accessible name (member text, bidi controls dropped). */
  title: string;
  canContact: boolean;
  disabledReason: string | null;
  /** The local path the guest's login comes back to. */
  returnTo: string;
  /** The /dev/ui gallery only: show a failure at once. */
  initialProblem?: string;
}

export function contactProblemOf(code: string, retryAfter: number | null): string {
  switch (code) {
    case "NOT_FOUND":
      return t("conversations.contact.error.unavailable");
    case "CONTEXT_CLOSED":
      return t("conversations.contact.error.closed");
    case "SELF_ACTION":
      return t("conversations.contact.error.self");
    case "BLOCKED":
      return t("conversations.contact.reason.blocked");
    case "RATE_LIMITED":
      return retryAfter === null
        ? t("conversations.contact.error.failed")
        : t("conversations.contact.error.rateLimited", { wait: formatWait(retryAfter) });
    case "EMAIL_NOT_CONFIRMED":
    case "TERMS_NOT_ACKNOWLEDGED":
      return t("conversations.contact.error.account");
    case "ACCOUNT_RESTRICTED":
    case "DELETION_PENDING":
      return t("conversations.contact.error.restricted");
    default:
      return t("conversations.contact.error.failed");
  }
}

export function ContactButton({
  contextType,
  contextId,
  title,
  canContact,
  disabledReason,
  returnTo,
  initialProblem,
}: ContactButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(initialProblem ?? null);
  const name = stripBidiControls(title);

  if (!canContact && disabledReason === "own_content") return null;

  if (!canContact && disabledReason === "sign_in_required") {
    const href = `${routes.login}?${new URLSearchParams({ next: returnTo }).toString()}`;
    return (
      <div className={styles.contact}>
        <a
          className={buttonClassName("primary", true)}
          href={href}
          aria-label={t("conversations.contact.guestName", { title: name })}
        >
          {t("conversations.contact.guest")}
        </a>
      </div>
    );
  }

  if (!canContact) {
    // Task 5.7 (DEC95 c): a block with the owner and no conversation yet, without saying who.
    const reason =
      disabledReason === "account_restricted"
        ? t("conversations.contact.reason.account_restricted")
        : disabledReason === "blocked"
          ? t("conversations.contact.reason.blocked")
          : contextType === "listing"
            ? t("conversations.contact.reason.context_closed_listing")
            : t("conversations.contact.reason.context_closed_wanted");
    return (
      <div className={styles.contact}>
        <Button variant="primary" fullWidth disabledReason={reason}>
          {t("conversations.contact.button")}
        </Button>
      </div>
    );
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setProblem(null);
    const result = await api.request<{ id: string }>(routes.api.conversations, {
      method: "POST",
      body: contextType === "listing" ? { listing_id: contextId } : { wanted_id: contextId },
    });
    if (!result.ok) {
      setPending(false);
      setProblem(contactProblemOf(result.code, result.retryAfter));
      return;
    }
    router.push(routes.conversation(result.data.id));
  }

  return (
    <div className={styles.contact}>
      <form method="post" onSubmit={(event) => void submit(event)}>
        <SubmitButton
          variant="primary"
          fullWidth
          loading={pending}
          loadingLabel={t("conversations.contact.pending")}
          aria-label={t("conversations.contact.buttonName", { title: name })}
        >
          {t("conversations.contact.button")}
        </SubmitButton>
      </form>
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
