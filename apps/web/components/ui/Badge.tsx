import type { ReactNode } from "react";
import { PackageCheck, Recycle, Sparkles, ThumbsUp, Wrench } from "lucide-react";
import type { enums } from "@souq/domain";
import { t } from "@souq/i18n";
import { cx } from "../../lib/cx";
import styles from "./Badge.module.css";

export type BadgeVariant = "negotiable" | "condition" | "neutral" | "urgent" | "danger";

export function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return <span className={cx(styles.badge, styles[variant])}>{children}</span>;
}

export function NegotiableBadge() {
  return <Badge variant="negotiable">{t("ui.badge.negotiable")}</Badge>;
}

type Condition = enums.Condition;

const conditionClass: Record<Condition, string | undefined> = {
  new_boxed: styles.condNew,
  like_new: styles.condLikeNew,
  good: styles.condGood,
  fair: styles.condFair,
  used: styles.condUsed,
};

/** The condition's icon (decorative: the condition's name is always next to it). */
export function ConditionIcon({ condition, size = 16 }: { condition: Condition; size?: number }) {
  const props = { size, strokeWidth: 1.75, "aria-hidden": true, focusable: "false" } as const;
  switch (condition) {
    case "new_boxed":
      return <PackageCheck {...props} />;
    case "like_new":
      return <Sparkles {...props} />;
    case "good":
      return <ThumbsUp {...props} />;
    case "fair":
      return <Wrench {...props} />;
    case "used":
      return <Recycle {...props} />;
  }
}

/** DEC103 (task m2): the condition's icon in a square of its color (the wizard's cards). */
export function ConditionMark({ condition }: { condition: Condition }) {
  return (
    <span className={cx(styles.mark, conditionClass[condition])}>
      <ConditionIcon condition={condition} size={20} />
    </span>
  );
}

/**
 * DEC103 (item ق8): the item's condition as a chip with its own color, its icon and its name,
 * never color alone (the owner chose set A).
 */
export function ConditionChip({ condition }: { condition: Condition }) {
  return (
    <span className={cx(styles.badge, styles.chip, conditionClass[condition])}>
      <ConditionIcon condition={condition} />
      {t(`listing.condition.${condition}.label`)}
    </span>
  );
}
