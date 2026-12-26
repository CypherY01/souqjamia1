// /wanted/{id} «تفاصيل طلب» (task 4.6, plan/screens.md, FR25, owner item 1, TC11): the title, the
// budget («بلا ميزانية محددة», «مجاني» or the amount), «عاجل», the category (no meeting place since
// DEC96), the publication date, the description as plain text with its line breaks and
// safe links, and the requester (task 4.7: avatar, and the name links to the profile). A found or closed request keeps its page with its state, contact
// stopped. Anything the public may not see is the generic «غير متاح» page, the same for every
// reason. Task 5.1: «تواصل» (ContactButton) from API043's capabilities.
import { Store } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { t } from "@souq/i18n";
import { ContactButton } from "../../../components/conversations/ContactButton";
import { AdminReviewLink } from "../../../components/reports/AdminReviewLink";
import { ReportButton } from "../../../components/reports/ReportButton";
import reportStyles from "../../../components/reports/reports.module.css";
import { pageModeratable } from "../../../lib/admin/content-pages";
import { pageSession } from "../../../lib/auth/page";
import { favoriteModeOf } from "../../../lib/favorites/mode";
import { SafeText } from "../../../components/text/SafeText";
import { Alert } from "../../../components/ui/Alert";
import { InfoStrip } from "../../../components/ui/InfoStrip";
import { MemberSummary } from "../../../components/profile/MemberSummary";
import { Badge } from "../../../components/ui/Badge";
import { LinkButton } from "../../../components/ui/Button";
import { DateText } from "../../../components/ui/Display";
import { Budget } from "../../../components/wanted/WantedCard";
import styles from "../../../components/wanted/wanted.module.css";
import { routes } from "../../../lib/routes";
import { loadPublicWanted } from "../../../lib/wanted/pages";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

// The metadata and the page read the request once per request.
const wantedOf = cache((id: string) => loadPublicWanted(id));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const wanted = await wantedOf((await params).id);
  return { title: wanted === null ? t("errors.notFound.title") : wanted.title };
}

export default async function WantedItemPage({ params }: Props) {
  const wanted = await wantedOf((await params).id);
  if (wanted === null) notFound();
  const newTab = t("ui.newTab");
  const { requester } = wanted;

  return (
    <article className={styles.narrow}>
      <h1>
        <SafeText text={wanted.title} newTabLabel={newTab} links={false} />
      </h1>
      <p className={styles.badges}>
        {wanted.urgent && <Badge variant="condition">{t("wanted.card.urgent")}</Badge>}
        {wanted.status === "found" && (
          <Badge variant="neutral">{t("wanted.card.status.found")}</Badge>
        )}
        {wanted.status === "closed" && (
          <Badge variant="neutral">{t("wanted.card.status.closed")}</Badge>
        )}
      </p>
      {wanted.status !== "active" && (
        <Alert
          variant="info"
          title={
            wanted.status === "found"
              ? t("wanted.detail.foundTitle")
              : t("wanted.detail.closedTitle")
          }
        >
          <p>{t("wanted.detail.closedBody")}</p>
        </Alert>
      )}
      <ContactButton
        contextType="wanted"
        contextId={wanted.id}
        title={wanted.title}
        canContact={wanted.capabilities.can_contact}
        disabledReason={wanted.capabilities.disabled_reason}
        returnTo={routes.wantedItem(wanted.id)}
      />
      {/* Task 7.2 (DEC110 k): «أبلغ عن الطلب», a small line of its own, not for the owner. */}
      {wanted.capabilities.disabled_reason !== "own_content" && (
        <div className={reportStyles.row}>
          {/* Task 7.5 (DEC115 s): the panel instead, for a staff member who may act. */}
          {(await pageModeratable("wanted", [wanted.id])).has(wanted.id) ? (
            <AdminReviewLink type="wanted" id={wanted.id} />
          ) : (
            <ReportButton
              targetType="wanted"
              targetId={wanted.id}
              mode={favoriteModeOf(await pageSession())}
              returnTo={routes.wantedItem(wanted.id)}
            />
          )}
        </div>
      )}
      {wanted.capabilities.disabled_reason === "own_content" && (
        // DEC103 (task m2): a thin strip instead of the box.
        <InfoStrip
          tone="green"
          icon={<Store size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />}
          actions={
            <LinkButton href={routes.account.wanted} variant="secondary" size="sm">
              {t("wanted.detail.manage")}
            </LinkButton>
          }
        >
          {t("wanted.detail.ownTitle")}
        </InfoStrip>
      )}
      <dl className={styles.facts} aria-label={t("wanted.detail.facts")}>
        <div>
          <dt>{t("wanted.detail.budget")}</dt>
          <dd>
            <Budget budget={wanted.budget_minor} />
          </dd>
        </div>
        <div>
          <dt>{t("wanted.detail.category")}</dt>
          <dd>{wanted.category.label_ar}</dd>
        </div>
        <div>
          <dt>{t("wanted.detail.published")}</dt>
          <dd>
            <DateText value={wanted.created_at} />
          </dd>
        </div>
      </dl>
      <section className={styles.section} aria-labelledby="wanted-description-title">
        <h2 id="wanted-description-title">{t("wanted.detail.description")}</h2>
        <p className={styles.description}>
          <SafeText text={wanted.description} newTabLabel={newTab} />
        </p>
      </section>
      <section className={styles.section} aria-labelledby="requester-title">
        <h2 id="requester-title">{t("wanted.detail.requesterTitle")}</h2>
        <MemberSummary member={requester} showRating={false} />
      </section>
      <p>
        <LinkButton href={routes.wanted} variant="secondary">
          {t("wanted.detail.browseMore")}
        </LinkButton>
      </p>
    </article>
  );
}
