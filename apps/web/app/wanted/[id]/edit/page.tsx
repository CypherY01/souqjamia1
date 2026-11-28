// /wanted/{id}/edit «تعديل طلب الشراء» (task 4.6, plan/screens.md, FR27, UC09, DEC87). A member
// page for the requester's own request (another member's or an unknown one is the generic
// «غير متاح»). Only an active request that moderation has not hidden is editable (canEditWanted);
// otherwise the page says why. A category or meeting point that was deactivated after the request
// was published stays selected (the server keeps it while it is not changed).
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { canEditWanted } from "@souq/domain";
import { t } from "@souq/i18n";
import { Alert } from "../../../../components/ui/Alert";
import { LinkButton } from "../../../../components/ui/Button";
import { WantedForm } from "../../../../components/wanted/WantedForm";
import styles from "../../../../components/wanted/wanted.module.css";
import { memberDenial } from "../../../../lib/auth/guards";
import { requireMemberPage } from "../../../../lib/auth/page";
import { loadCatalog } from "../../../../lib/catalog";
import { appDb } from "../../../../lib/db/app-client";
import { traceIdOf } from "../../../../lib/http/trace";
import { routes } from "../../../../lib/routes";
import { loadOwnerWanted } from "../../../../lib/wanted/pages";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("wanted.form.editTitle") };

type Props = { params: Promise<{ id: string }> };

export default async function EditWantedPage({ params }: Props) {
  const { id } = await params;
  const auth = await requireMemberPage(routes.wantedEdit(id));
  const denial = memberDenial(auth.state);
  if (denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED") {
    return (
      <div className={styles.narrow}>
        <h1>{t("wanted.form.editTitle")}</h1>
        <Alert variant="warning" title={t(`wanted.blocked.${denial}.title`)}>
          <p>{t(`wanted.blocked.${denial}.body`)}</p>
        </Alert>
        <p>
          <LinkButton href={routes.account.home}>{t("wanted.blocked.account")}</LinkButton>
        </p>
      </div>
    );
  }

  const wanted = await loadOwnerWanted(auth, id);
  if (wanted === null) notFound();
  if (!canEditWanted(wanted)) {
    return (
      <div className={styles.narrow}>
        <h1>{t("wanted.form.editTitle")}</h1>
        <Alert variant="info" title={t("wanted.form.notEditableTitle")}>
          <p>{t("wanted.form.notEditableBody")}</p>
        </Alert>
        <p>
          <LinkButton href={routes.account.wanted} variant="secondary">
            {t("wanted.form.back")}
          </LinkButton>
        </p>
      </div>
    );
  }

  const catalog = await loadCatalog(appDb(), traceIdOf(await headers()));
  const categories = catalog.categories.map((category) => ({
    id: category.id,
    label: category.label_ar,
  }));
  if (!categories.some((category) => category.id === wanted.category.id)) {
    categories.push({ id: wanted.category.id, label: wanted.category.label_ar });
  }
  const points = catalog.meeting_points.map((point) => ({ id: point.id, label: point.label_ar }));
  if (wanted.location !== null && !points.some((point) => point.id === wanted.location?.id)) {
    points.push({ id: wanted.location.id, label: wanted.location.label_ar });
  }

  return (
    <div className={styles.narrow}>
      <h1>{t("wanted.form.editTitle")}</h1>
      <p className={styles.intro}>{t("wanted.form.editIntro")}</p>
      <WantedForm
        catalog={{ categories, points }}
        wanted={{
          id: wanted.id,
          title: wanted.title,
          description: wanted.description,
          categoryId: wanted.category.id,
          locationId: wanted.location?.id ?? null,
          budgetMinor: wanted.budget_minor,
          urgent: wanted.urgent,
          version: wanted.version,
        }}
      />
    </div>
  );
}
