// «بطاقة طلب الشراء» (chapter 02, plan/screens.md, task 4.6): the title (the link to the request),
// a short description, the budget («بلا ميزانية محددة», «مجاني» or the amount, DEC18), the
// category, «عاجل» and the state in text (never color alone), the meeting point or «بلا مكان
// محدد», and a relative date. No image. The whole card is the link's target area.
// No "use client": the server renders it, and «أظهر المزيد» renders more of it.
import Link from "next/link";
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import type { WantedCard as Card } from "../../lib/wanted/public";
import { SafeText } from "../text/SafeText";
import { Badge, StudentBadge } from "../ui/Badge";
import { Price, RelativeDate } from "../ui/Display";
import styles from "./wanted.module.css";

/** «بلا ميزانية محددة» for null, «مجاني» for zero, else the amount (DEC18). */
export function Budget({ budget }: { budget: number | null }) {
  return budget === null ? <>{t("wanted.card.budgetNone")}</> : <Price halalas={budget} />;
}

interface WantedCardProps {
  card: Card;
  /** The server's time of the page, so every card's relative date uses the same clock. */
  now: Date;
  headingLevel?: 2 | 3;
}

export function WantedCard({ card, now, headingLevel = 3 }: WantedCardProps) {
  const Heading = `h${String(headingLevel)}` as "h2" | "h3";
  const newTab = t("ui.newTab");
  return (
    <article className={styles.card}>
      <Heading className={styles.title}>
        <Link className={styles.link} href={routes.wantedItem(card.id)}>
          <SafeText text={card.title} newTabLabel={newTab} links={false} />
        </Link>
      </Heading>
      <p className={styles.excerpt}>
        <SafeText text={card.description} newTabLabel={newTab} links={false} />
      </p>
      <p className={styles.budget}>
        <span className="visually-hidden">{t("wanted.card.budget")} </span>
        <Budget budget={card.budget_minor} />
      </p>
      <p className={styles.badges}>
        {card.urgent && <Badge variant="condition">{t("wanted.card.urgent")}</Badge>}
        {card.status !== "active" && (
          <Badge variant="neutral">
            {card.status === "found"
              ? t("wanted.card.status.found")
              : t("wanted.card.status.closed")}
          </Badge>
        )}
        <Badge variant="neutral">{card.category.label_ar}</Badge>
        {card.requester_student_badge && <StudentBadge />}
      </p>
      <p className={styles.meta}>
        <span>{card.location?.label_ar ?? t("wanted.card.noLocation")}</span>
        <RelativeDate value={card.created_at} now={now} />
      </p>
    </article>
  );
}
