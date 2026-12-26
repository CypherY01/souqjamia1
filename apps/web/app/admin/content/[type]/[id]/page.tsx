// /admin/content/{type}/{id} «صفحة المحتوى» (task 7.5, FR54, SEC08, SEC09, TC57, DEC115): one
// listing, request or shown review for a staff member who may see its owner (else the same «المحتوى
// غير متاح»); each opening is audited (content.viewed). The action beside it from 1440, a fixed bar
// below that; a block in words, or the open case's link, instead of it. Read on the server through
// app.admin_content() and its companions (DEC77). Distinct states: the content, not available,
// and a failed read with a retry.
import type { Metadata } from "next";
import { t } from "@souq/i18n";
import { ContentActions } from "../../../../../components/admin/content/ContentActions";
import {
  ContentBody,
  ContentFacts,
  ContentHead,
  ContentHistory,
  ContentReports,
} from "../../../../../components/admin/content/ContentView";
import styles from "../../../../../components/admin/reports/reports.module.css";
import { LinkButton } from "../../../../../components/ui/Button";
import { ErrorState } from "../../../../../components/ui/States";
import { loadAdminContent } from "../../../../../lib/admin/content-pages";
import { adminMetadata, requireStaffPage } from "../../../../../lib/admin/pages";
import { serverEnv } from "../../../../../lib/env";
import { routes } from "../../../../../lib/routes";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.content.title");
}

export default async function AdminContentItemPage({
  params,
}: {
  params: Promise<{ type: string; id: string }>;
}) {
  const { type, id } = await params;
  const state = await requireStaffPage(routes.admin.contentItem(type, id));
  if (state.kind !== "live") return null;
  const result = await loadAdminContent(state.auth, type, id);
  if (result.kind !== "ok") {
    return (
      <div className={styles.page}>
        <p className={styles.back}>
          <a href={routes.admin.content}>{t("admin.content.back")}</a>
        </p>
        <h1>{t("admin.content.title")}</h1>
        {result.kind === "not_found" ? (
          <ErrorState
            title={t("admin.content.notFoundTitle")}
            body={t("admin.content.notFoundBody")}
          />
        ) : (
          <ErrorState
            title={t("admin.content.loadError")}
            body={t("admin.cases.errorBody")}
            action={
              <LinkButton href={routes.admin.contentItem(type, id)} variant="secondary">
                {t("admin.cases.retry")}
              </LinkButton>
            }
          />
        )}
      </div>
    );
  }
  const { detail } = result;
  return (
    <div
      className={styles.case}
      data-admin-content-page={detail.hidden_at === null ? "visible" : "hidden"}
    >
      <div className={styles.caseHead}>
        <p className={styles.back}>
          <a href={`${routes.admin.content}?type=${detail.type}`}>{t("admin.content.back")}</a>
        </p>
        <ContentHead detail={detail} />
      </div>
      <div className={styles.caseSide}>
        <ContentActions detail={detail} siteKey={serverEnv().NEXT_PUBLIC_TURNSTILE_SITE_KEY} />
      </div>
      <div className={styles.caseMain}>
        <ContentFacts detail={detail} />
        <ContentBody detail={detail} />
        <ContentReports detail={detail} />
        <ContentHistory detail={detail} />
      </div>
    </div>
  );
}
