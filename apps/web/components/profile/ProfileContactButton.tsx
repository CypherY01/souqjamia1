"use client";

// DEC104 (task m2, owner review 2 item 5): «راسل البائع» on /profile/{id}. The server decides what
// it does (lib/profile/pages.ts, loadProfileContact):
//  - guest: a plain link to the login page that comes back to the profile (no JavaScript needed);
//  - conversation: a plain link to the reader's latest conversation with this member;
//  - one open item: a form that starts (or returns) the conversation on it, API051;
//  - several: «عن أي إعلان أو طلب؟», a dialog with each listing and request, each a form to API051.
// A conversation always has one context (DEC10): the profile itself is never one.
import { useRouter } from "next/navigation";
import { useRef, useState, type SubmitEvent } from "react";
import { stripBidiControls } from "@souq/domain";
import { formatPrice, t } from "@souq/i18n";
import { MessageCircle } from "lucide-react";
import { api } from "../../lib/client/api";
import { useHydrated } from "../../lib/client/use-hydrated";
import type { ContactItem } from "../../lib/profile/public";
import { routes } from "../../lib/routes";
import { contactProblemOf } from "../conversations/ContactButton";
import { SafeText } from "../text/SafeText";
import { Button, LinkButton, buttonClassName } from "../ui/Button";
import { SubmitButton } from "../ui/SubmitButton";
import dialogStyles from "../ui/Dialog.module.css";
import styles from "./profile.module.css";

export type ProfileContactProps =
  | { kind: "guest"; profileId: string }
  | { kind: "conversation"; conversationId: string }
  | { kind: "items"; items: ContactItem[] };

const icon = <MessageCircle size={18} strokeWidth={1.75} aria-hidden="true" focusable="false" />;

function amountText(item: ContactItem): string {
  if (item.type === "listing") return formatPrice(item.amountMinor ?? 0);
  return item.amountMinor === null
    ? t("conversations.context.noBudget")
    : `${t("conversations.context.budget")} ${formatPrice(item.amountMinor)}`;
}

/** Starts (or returns) the conversation on one item, then opens it. */
function useStart() {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  async function start(item: ContactItem): Promise<void> {
    if (pending !== null) return;
    setPending(item.id);
    setProblem(null);
    const result = await api.request<{ id: string }>(routes.api.conversations, {
      method: "POST",
      body: item.type === "listing" ? { listing_id: item.id } : { wanted_id: item.id },
    });
    if (!result.ok) {
      setPending(null);
      setProblem(contactProblemOf(result.code, result.retryAfter));
      return;
    }
    router.push(routes.conversation(result.data.id));
  }
  return { pending, problem, start };
}

export function ProfileContactButton(props: ProfileContactProps) {
  if (props.kind === "guest") {
    const next = routes.profile(props.profileId);
    return (
      <a
        className={buttonClassName("primary")}
        href={`${routes.login}?${new URLSearchParams({ next }).toString()}`}
        data-profile-contact=""
      >
        {icon}
        {t("profile.contact.button")}
      </a>
    );
  }
  if (props.kind === "conversation") {
    return (
      <LinkButton href={routes.conversation(props.conversationId)} data-profile-contact="">
        {icon}
        {t("profile.contact.button")}
      </LinkButton>
    );
  }
  const [only] = props.items;
  return props.items.length === 1 && only !== undefined ? (
    <OneItem item={only} />
  ) : (
    <ChooseItem items={props.items} />
  );
}

function OneItem({ item }: { item: ContactItem }) {
  const { pending, problem, start } = useStart();
  return (
    <div className={styles.contact} data-profile-contact="">
      <form
        method="post"
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          void start(item);
        }}
      >
        <SubmitButton
          variant="primary"
          loading={pending !== null}
          loadingLabel={t("conversations.contact.pending")}
          aria-label={t("profile.contact.buttonName", { title: stripBidiControls(item.title) })}
        >
          {icon}
          {t("profile.contact.button")}
        </SubmitButton>
      </form>
      {problem !== null && (
        <p className={styles.contactProblem} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

function ChooseItem({ items }: { items: ContactItem[] }) {
  const hydrated = useHydrated();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { pending, problem, start } = useStart();
  return (
    <div className={styles.contact} data-profile-contact="">
      <Button
        variant="primary"
        aria-haspopup="dialog"
        preparing={!hydrated}
        onClick={() => dialogRef.current?.showModal()}
      >
        {icon}
        {t("profile.contact.button")}
      </Button>
      <dialog
        ref={dialogRef}
        className={dialogStyles.dialog}
        aria-labelledby="profile-contact-title"
      >
        <h2 id="profile-contact-title" className={dialogStyles.title}>
          {t("profile.contact.chooseTitle")}
        </h2>
        <div className={dialogStyles.body}>
          <ul className={styles.contactItems}>
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={styles.contactItem}
                  disabled={pending !== null}
                  aria-busy={pending === item.id ? true : undefined}
                  onClick={() => void start(item)}
                >
                  <span className={styles.contactKind}>
                    {t(
                      item.type === "listing"
                        ? "conversations.inbox.aboutListing"
                        : "conversations.inbox.aboutWanted",
                    )}
                  </span>
                  <span className={styles.contactTitle}>
                    <SafeText text={item.title} newTabLabel={t("ui.newTab")} links={false} />
                  </span>
                  <bdi className={styles.contactAmount}>{amountText(item)}</bdi>
                </button>
              </li>
            ))}
          </ul>
          {problem !== null && (
            <p className={styles.contactProblem} role="alert">
              {problem}
            </p>
          )}
        </div>
        <div className={dialogStyles.actions}>
          <Button type="button" variant="ghost" onClick={() => dialogRef.current?.close()}>
            {t("profile.contact.close")}
          </Button>
        </div>
      </dialog>
    </div>
  );
}
