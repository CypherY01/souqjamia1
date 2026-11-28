// Task 4.6 in the component gallery: wanted cards in each state (no budget, free, an amount,
// urgent, found, closed), the filters, the results with exact and close cards, the form, and
// «طلباتي» with an active, a found, a closed (reopened once) and a hidden request. The ids are of
// no request, so the gallery's actions answer «لم نجد هذا الطلب».
import { t } from "@souq/i18n";
import { MyWanted } from "../../../components/wanted/MyWanted";
import { WantedCard } from "../../../components/wanted/WantedCard";
import { WantedFilters } from "../../../components/wanted/WantedFilters";
import { WantedForm } from "../../../components/wanted/WantedForm";
import { WantedResults } from "../../../components/wanted/WantedResults";
import type { CatalogRef, MeetingPointRef } from "../../../lib/catalog";
import type { OwnerWanted } from "../../../lib/wanted/manage";
import type { WantedCard as Card } from "../../../lib/wanted/public";
import styles from "./page.module.css";

const category: CatalogRef = {
  id: "00000000-0000-4000-8000-000000000001",
  key: "books_study",
  label_ar: t("dev.listings.category"),
  label_en: null,
};
const point: MeetingPointRef = {
  id: "00000000-0000-4000-8000-000000000002",
  key: "dev-point",
  kind: "campus",
  label_ar: t("dev.listings.point"),
  label_en: null,
};

function card(n: number, title: string, overrides: Partial<Card>, createdAt: Date): Card {
  return {
    id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`,
    title,
    description: t("dev.wanted.description"),
    category,
    location: point,
    budget_minor: null,
    urgent: false,
    status: "active",
    requester_student_badge: false,
    created_at: createdAt.toISOString(),
    ...overrides,
  };
}

function owned(card: Card, overrides: Partial<OwnerWanted>, now: Date): OwnerWanted {
  return {
    ...card,
    closed_reason: null,
    first_closed_at: null,
    closed_at: null,
    reopen_count: 0,
    expires_at: new Date(now.getTime() + 40 * 86_400_000).toISOString(),
    reopen_available_until: null,
    moderation_hidden: false,
    version: 1,
    updated_at: card.created_at,
    ...overrides,
  };
}

export function WantedGallery({ now }: { now: Date }) {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const cards: Card[] = [
    card(1, t("dev.wanted.none"), {}, daysAgo(0.1)),
    card(2, t("dev.wanted.free"), { budget_minor: 0, urgent: true, location: null }, daysAgo(1)),
    card(3, t("dev.wanted.amount"), { budget_minor: 150_050 }, daysAgo(3)),
    card(4, t("dev.wanted.found"), { status: "found" }, daysAgo(10)),
    card(5, t("dev.wanted.closed"), { status: "closed", budget_minor: 2_000 }, daysAgo(20)),
  ];
  const results: Card[] = [
    { ...card(6, t("dev.listings.exact"), {}, daysAgo(1)), match: "exact" },
    { ...card(7, t("dev.listings.close"), { urgent: true }, daysAgo(2)), match: "close" },
  ];
  const mine: OwnerWanted[] = [
    owned(card(8, t("dev.wanted.amount"), { budget_minor: 40_000 }, daysAgo(5)), {}, now),
    owned(
      card(9, t("dev.wanted.found"), { status: "found" }, daysAgo(12)),
      {
        first_closed_at: daysAgo(2).toISOString(),
        closed_at: daysAgo(2).toISOString(),
        reopen_available_until: new Date(now.getTime() + 28 * 86_400_000).toISOString(),
      },
      now,
    ),
    owned(
      card(10, t("dev.wanted.closed"), { status: "closed" }, daysAgo(70)),
      {
        closed_reason: "expired",
        first_closed_at: daysAgo(10).toISOString(),
        closed_at: daysAgo(1).toISOString(),
        reopen_count: 1,
      },
      now,
    ),
    owned(card(11, t("dev.wanted.none"), {}, daysAgo(4)), { moderation_hidden: true }, now),
  ];

  return (
    <>
      <h3>{t("dev.wanted.cards")}</h3>
      <ul className={styles.listingGrid}>
        {cards.map((item) => (
          <li key={item.id}>
            <WantedCard card={item} now={now} />
          </li>
        ))}
      </ul>
      <h3>{t("dev.wanted.filters")}</h3>
      <WantedFilters
        filters={{ q: null, category: null, location: null, urgent: true }}
        catalog={{ categories: [category], meeting_points: [point] }}
      />
      <h3>{t("dev.wanted.results")}</h3>
      <WantedResults
        initialCards={results}
        initialCursor={null}
        query="q=dev"
        now={now.toISOString()}
      />
      <h3>{t("dev.wanted.form")}</h3>
      <WantedForm
        catalog={{
          categories: [{ id: category.id, label: category.label_ar }],
          points: [{ id: point.id, label: point.label_ar }],
        }}
      />
      <h3>{t("dev.wanted.mine")}</h3>
      <MyWanted tab="active" initialItems={mine} initialCursor={null} now={now.toISOString()} />
    </>
  );
}
