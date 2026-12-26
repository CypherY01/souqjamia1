// /profile/{id} «الملف العام» (task 4.7, plan/screens.md, FR14, UC04, TC05, TC80, DEC88): the avatar
// or initial, the name, the college, the join month and «بائع جديد», then four tabs in the URL
// (owner item e): «المعروضة» and «المباعة» (API018, newest and last sold first, owner item f, with
// the favorite control, owner item d), «طلبات الشراء» (the active requests, DEC88 item a) and
// «التقييمات» (task 6.2, API019, DEC108: the shown reviews, newest first, with the rating in the
// header). «أظهر المزيد» is a link to the next page, so it works without JavaScript. A hidden, deleted or unknown profile is the generic «غير متاح» page (DEC88 item c).
// DEC104 (task m2): «راسل البائع» under the header (ProfileContactButton, loadProfileContact).
// Task 7.2 (owner edit 1): the ⋮ next to it, with «أبلغ عن هذا العضو» (ReportMenu).
import { User } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { formatMonth, formatNumber, t } from "@souq/i18n";
import { MarketResults } from "../../../components/listings/MarketResults";
import styles from "../../../components/profile/profile.module.css";
import { SafeText } from "../../../components/text/SafeText";
import { RatingSummary } from "../../../components/reviews/RatingStars";
import { ReviewList } from "../../../components/reviews/ReviewList";
import { InfoStrip } from "../../../components/ui/InfoStrip";
import { Avatar } from "../../../components/ui/Avatar";
import { StudentBadge } from "../../../components/ui/Badge";
import { LinkButton } from "../../../components/ui/Button";
import { EmptyState, ErrorState } from "../../../components/ui/States";
import { WantedCard } from "../../../components/wanted/WantedCard";
import { pageFavoriteMode, pageNow } from "../../../lib/listings/pages";
import { ProfileContactButton } from "../../../components/profile/ProfileContactButton";
import { ReportMenu } from "../../../components/reports/ReportMenu";
import { pageModeratable } from "../../../lib/admin/content-pages";
import { loadProfileContact, loadProfilePage, profileTabOf } from "../../../lib/profile/pages";
import type { ProfileTab } from "../../../lib/profile/public";
import { routes } from "../../../lib/routes";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const TABS: readonly ProfileTab[] = ["listings", "sold", "wanted", "reviews"];

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function tabHref(id: string, tab: ProfileTab): string {
  return tab === "listings" ? routes.profile(id) : `${routes.profile(id)}?tab=${tab}`;
}

// The metadata and the page read the profile once per request.
const pageOf = cache((id: string, tab: ProfileTab, cursor: string | null) =>
  loadProfilePage(id, tab, cursor),
);

async function request(props: Props) {
  const { id } = await props.params;
  const search = await props.searchParams;
  const tab = profileTabOf(single(search.tab));
  const raw = single(search.cursor);
  const cursor = tab === "wanted" ? null : raw === undefined || raw === "" ? null : raw;
  return { id, tab, cursor };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { id, tab, cursor } = await request(props);
  const result = await pageOf(id, tab, cursor);
  return {
    title: result.kind === "ok" ? result.data.profile.display_name : t("errors.notFound.title"),
  };
}

export default async function ProfilePage(props: Props) {
  const { id, tab, cursor } = await request(props);
  const result = await pageOf(id, tab, cursor);
  if (result.kind === "notFound") notFound();
  if (result.kind === "failed") {
    return (
      <ErrorState
        headingLevel={1}
        title={t("profile.page.failedTitle")}
        body={t("profile.page.failedBody")}
        action={
          <LinkButton href={tabHref(id, tab)} variant="secondary">
            {t("profile.page.retry")}
          </LinkButton>
        }
      />
    );
  }
  if (result.kind === "invalid") {
    return (
      <EmptyState
        headingLevel={1}
        title={t("profile.page.invalidTitle")}
        body={t("profile.page.invalidBody")}
        action={
          <LinkButton href={tabHref(id, tab)} variant="secondary">
            {t("profile.page.backToStart")}
          </LinkButton>
        }
      />
    );
  }

  const { profile, counts, listings, wanted, reviews } = result.data;
  const own = result.viewerId === profile.id;
  const now = pageNow();
  const favoriteMode = await pageFavoriteMode();
  // DEC104 (task m2): «راسل البائع» for anyone but the profile's owner.
  const contact = own ? ({ kind: "none" } as const) : await loadProfileContact(profile.id);
  // Task 7.5 (DEC115 s): for a staff member only, what they may act on in the panel.
  const adminMember =
    !own && (await pageModeratable("user", [profile.id])).has(profile.id)
      ? routes.admin.account(profile.id)
      : null;
  const adminReviews = await pageModeratable(
    "review",
    reviews === null ? [] : reviews.reviews.map((review) => review.id),
  );
  const count: Record<ProfileTab, number | null> = {
    listings: counts.active,
    sold: counts.sold,
    wanted: counts.wanted,
    reviews: profile.rating.count,
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Avatar name={profile.display_name} image={profile.avatar} size="lg" decorative />
        <div>
          <h1>
            <SafeText text={profile.display_name} newTabLabel={t("ui.newTab")} links={false} />
          </h1>
          {profile.student_badge && <StudentBadge info />}
          <ul className={styles.facts} aria-label={t("profile.page.label")}>
            {profile.college !== null && <li>{profile.college.label_ar}</li>}
            <li>
              {t("profile.member.joined")} <bdi>{formatMonth(profile.joined_month)}</bdi>
            </li>
            <li>
              <RatingSummary rating={profile.rating} />
            </li>
          </ul>
        </div>
      </header>
      {!own && (
        <div className={styles.contactRow}>
          {contact.kind === "guest" && <ProfileContactButton kind="guest" profileId={profile.id} />}
          {contact.kind === "conversation" && (
            <ProfileContactButton kind="conversation" conversationId={contact.id} />
          )}
          {contact.kind === "items" && <ProfileContactButton kind="items" items={contact.items} />}
          {/* Task 7.2 (owner edit 1, DEC110 k): the profile's ⋮ with «أبلغ عن هذا العضو». */}
          <ReportMenu
            variant="header"
            targetType="user"
            targetId={profile.id}
            menuLabel={t("reports.button.profileMenu")}
            itemLabel={t("reports.button.user")}
            mode={favoriteMode}
            returnTo={tabHref(profile.id, tab)}
            blockUserId={profile.id}
            adminHref={adminMember}
          />
        </div>
      )}
      {own && (
        <div className={styles.own}>
          <InfoStrip
            tone="green"
            icon={<User size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />}
            actions={
              <LinkButton href={routes.account.profile} variant="secondary" size="sm">
                {t("profile.page.edit")}
              </LinkButton>
            }
          >
            {t("profile.page.own")}
          </InfoStrip>
        </div>
      )}
      <nav aria-label={t("profile.page.tabs")}>
        <ul className={styles.tabs}>
          {TABS.map((item) => {
            const value = count[item];
            return (
              <li key={item}>
                <Link
                  className={styles.tab}
                  href={tabHref(profile.id, item)}
                  aria-current={item === tab ? "page" : undefined}
                >
                  {t(`profile.page.tab.${item}`)}
                  {value !== null && (
                    <bdi>{t("profile.page.count", { count: formatNumber(value) })}</bdi>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <section aria-labelledby="profile-tab-title">
        <h2 id="profile-tab-title" className="visually-hidden">
          {t(`profile.page.tab.${tab}`)}
        </h2>
        {listings !== null &&
          (listings.cards.length === 0 ? (
            <EmptyState title={t(`profile.page.empty.${tab === "sold" ? "sold" : "listings"}`)} />
          ) : (
            <MarketResults
              key={`${tab}:${cursor ?? ""}`}
              initialCards={listings.cards}
              initialCursor={listings.nextCursor}
              query={`status=${tab === "sold" ? "sold" : "active"}`}
              pageQuery={tab === "sold" ? "tab=sold" : ""}
              apiPath={routes.api.profileListings(profile.id)}
              pagePath={routes.profile(profile.id)}
              now={now.toISOString()}
              favorite={{ mode: favoriteMode, returnTo: tabHref(profile.id, tab) }}
            />
          ))}
        {wanted !== null &&
          (wanted.length === 0 ? (
            <EmptyState title={t("profile.page.empty.wanted")} />
          ) : (
            <ul className={styles.grid}>
              {wanted.map((card) => (
                <li key={card.id}>
                  <WantedCard card={card} now={now} />
                </li>
              ))}
            </ul>
          ))}
        {reviews !== null &&
          (reviews.reviews.length === 0 ? (
            <EmptyState
              title={t("profile.page.empty.reviews")}
              body={t("profile.page.reviewsNote")}
            />
          ) : (
            <>
              <ReviewList
                reviews={reviews.reviews}
                report={{
                  mode: favoriteMode,
                  viewerId: result.viewerId,
                  returnTo: tabHref(profile.id, "reviews"),
                  moderatable: adminReviews,
                }}
              />
              {reviews.nextCursor !== null && (
                <p>
                  <LinkButton
                    href={`${tabHref(profile.id, "reviews")}&cursor=${encodeURIComponent(reviews.nextCursor)}`}
                    variant="ghost"
                  >
                    {t("reviews.list.more")}
                  </LinkButton>
                </p>
              )}
            </>
          ))}
      </section>
    </div>
  );
}
