// Task 5.1 (FR28, DEC11, owner item g): what a conversation is about. The snapshot of its start
// (title, price or budget, the thumbnail while its public copy exists) with the status of now as
// text, and a link to the listing or request while the public may see it; «غير متاح» otherwise.
// No "use client": the server renders it.
import Link from "next/link";
import { t } from "@souq/i18n";
import type { ConversationContext } from "../../lib/conversations/conversations";
import { routes } from "../../lib/routes";
import { SafeText } from "../text/SafeText";
import { Badge } from "../ui/Badge";
import { Money, Price } from "../ui/Display";
import styles from "./conversations.module.css";

/** The context's status as words (never color alone), or «غير متاح». */
export function contextStatusText(context: ConversationContext): string {
  if (!context.available) return t("conversations.context.unavailable");
  if (context.type === "listing") {
    switch (context.status) {
      case "active":
        return t("conversations.context.status.listing.active");
      case "sold":
        return t("conversations.context.status.listing.sold");
      default:
        return t("conversations.context.status.listing.archived");
    }
  }
  switch (context.status) {
    case "active":
      return t("conversations.context.status.wanted.active");
    case "found":
      return t("conversations.context.status.wanted.found");
    default:
      return t("conversations.context.status.wanted.closed");
  }
}

export function ContextAmount({ context }: { context: ConversationContext }) {
  if (context.type === "listing") {
    return context.price_minor === null ? null : <Price halalas={context.price_minor} />;
  }
  return context.budget_minor === null ? (
    <>{t("conversations.context.noBudget")}</>
  ) : (
    <>
      {t("conversations.context.budget")} <Money halalas={context.budget_minor} />
    </>
  );
}

export function ContextCard({ context }: { context: ConversationContext }) {
  const href =
    context.type === "listing" ? routes.listing(context.id) : routes.wantedItem(context.id);
  return (
    <section className={styles.contextCard} aria-labelledby="conversation-context-title">
      <h2 id="conversation-context-title" className="visually-hidden">
        {t("conversations.conversation.contextTitle")}
      </h2>
      {context.thumbnail !== null && (
        // The worker already made the sizes (DEC08): no next/image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className={styles.thumbnail}
          src={context.thumbnail.w150}
          alt={""}
          width={96}
          height={96}
          loading="lazy"
        />
      )}
      <div className={styles.contextBody}>
        <p className={styles.contextKind}>
          {context.type === "listing"
            ? t("conversations.context.listing")
            : t("conversations.context.wanted")}{" "}
          <Badge variant="neutral">{contextStatusText(context)}</Badge>
        </p>
        <p className={styles.contextTitle}>
          <SafeText text={context.title} newTabLabel={t("ui.newTab")} links={false} />
        </p>
        <p className={styles.contextAmount}>
          <ContextAmount context={context} />
        </p>
        <p className={styles.muted}>{t("conversations.context.snapshotNote")}</p>
        {context.available ? (
          <p>
            <Link className={styles.link} href={href}>
              {context.type === "listing"
                ? t("conversations.context.open")
                : t("conversations.context.openWanted")}
            </Link>
          </p>
        ) : (
          <p className={styles.muted}>{t("conversations.context.unavailableBody")}</p>
        )}
      </div>
    </section>
  );
}
