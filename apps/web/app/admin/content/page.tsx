// /admin/content «المحتوى» (task 7.5, FR54, API089, DEC115 b and c): the listings, the requests or
// the shown reviews, starting with the hidden ones (their public page is a 404, so their hiding
// is lifted from here). No text search. Read on the server through app.admin_contents() (DEC77)
// in a live admin session; the tabs and the filter are links and work without JavaScript.
// Distinct states: the list, nothing in this filter, a bad link, and a failed read with a retry;
// the panel's gate when the session ends.
import type { Metadata } from "next";
import { CONTENT_FILTERS, CONTENT_TYPES, type ContentFilter, type ContentType } from "@souq/domain";
import { t } from "@souq/i18n";
import { ContentList } from "../../../components/admin/content/ContentList";
import styles from "../../../components/admin/reports/reports.module.css";
import reportStyles from "../../../components/reports/reports.module.css";
import { LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import wantedStyles from "../../../components/wanted/wanted.module.css";
import { loadAdminContents } from "../../../lib/admin/content-pages";
import { adminMetadata, requireStaffPage } from "../../../lib/admin/pages";
import { cx } from "../../../lib/cx";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return adminMetadata("admin.contents.title");
}

type SearchParams = Record<string, string | string[] | undefined>;

function first(raw: SearchParams, name: string): string {
  const value = raw[name];
  return ((Array.isArray(value) ? value[0] : value) ?? "").trim();
}

function hrefOf(type: ContentType, filter: ContentFilter, cursor: string | null = null): string {
  const params = new URLSearchParams();
  if (type !== "listing") params.set("type", type);
  if (filter !== "hidden") params.set("moderation", filter);
  if (cursor !== null) params.set("cursor", cursor);
  const query = params.toString();
  return query === "" ? routes.admin.content : `${routes.admin.content}?${query}`;
}

export default async function AdminContentPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const state = await requireStaffPage(routes.admin.content);
  if (state.kind !== "live") return null;
  const raw = await searchParams;
  const type = CONTENT_TYPES.find((value) => value === first(raw, "type")) ?? "listing";
  const filter = CONTENT_FILTERS.find((value) => value === first(raw, "moderation")) ?? "hidden";
  const params = new URLSearchParams({ type, moderation: filter });
  const cursor = first(raw, "cursor");
  if (cursor !== "") params.set("cursor", cursor);
  const result = await loadAdminContents(state.auth, params);

  return (
    <div className={styles.page}>
      <h1>{t("admin.contents.title")}</h1>
      <nav aria-label={t("admin.contents.types")}>
        <ul className={wantedStyles.tabs}>
          {CONTENT_TYPES.map((value) => (
            <li key={value}>
              <a
                className={wantedStyles.tab}
                href={hrefOf(value, filter)}
                aria-current={value === type ? "page" : undefined}
              >
                {t(`admin.contents.type.${value}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label={t("admin.contents.filter.label")} className={styles.filterGroup}>
        <p className={styles.filterLabel} aria-hidden="true">
          {t("admin.contents.filter.label")}
        </p>
        <ul className={reportStyles.filters}>
          {CONTENT_FILTERS.map((value) => (
            <li key={value}>
              <a
                className={cx(wantedStyles.tab, reportStyles.filter)}
                href={hrefOf(type, value)}
                aria-current={value === filter ? "page" : undefined}
              >
                {t(`admin.contents.filter.${value}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-labelledby="contents-list" className={styles.lines}>
        <h2 id="contents-list" className="visually-hidden">
          {t(`admin.contents.type.${type}`)}
        </h2>
        {result.kind === "ok" &&
          (result.page.items.length === 0 ? (
            <EmptyState
              title={t(`admin.contents.empty.${filter}`)}
              body={t("admin.contents.emptyBody")}
            />
          ) : (
            <>
              <ContentList items={result.page.items} />
              {result.page.nextCursor !== null && (
                <p>
                  <LinkButton href={hrefOf(type, filter, result.page.nextCursor)} variant="ghost">
                    {t("admin.contents.more")}
                  </LinkButton>
                </p>
              )}
            </>
          ))}
        {result.kind === "invalid" && (
          <ErrorState
            title={t("admin.contents.errorTitle")}
            body={t("admin.cases.invalid")}
            action={
              <LinkButton href={routes.admin.content} variant="secondary">
                {t("admin.contents.fromStart")}
              </LinkButton>
            }
          />
        )}
        {result.kind === "failed" && (
          <ErrorState
            title={t("admin.contents.errorTitle")}
            body={t("admin.cases.errorBody")}
            action={
              <LinkButton href={hrefOf(type, filter)} variant="secondary">
                {t("admin.cases.retry")}
              </LinkButton>
            }
          />
        )}
      </section>
    </div>
  );
}
