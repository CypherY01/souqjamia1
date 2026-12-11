// The market's search and filters (task 4.3, FR07 to FR12): a GET form to /market, so it works
// without JavaScript and every filter lives in the URL. It never carries the cursor, so applying
// it shows the first page (FR12). «إعادة ضبط» is a link to /market (the defaults).
// Owner, m2 review items 2, 5, 6 and 9: the search box is the header's (HeaderSearchField), so
// this form is one line under the title: category, condition and order, each a compact select
// whose first option names it («كل الفئات», «كل الحالات», «الأحدث»), its label for screen
// readers, and the current text in a hidden field. With JavaScript a changed select opens the
// clean URL at once (SubmitOnChange); without it «اعرض النتائج» sends the form and the proxy
// drops the empty values. «إعادة ضبط» shows only when something is chosen and the empty state
// does not show its own (showReset); the page keys this form by its filters, so a navigation
// shows the new values.
import Link from "next/link";
import type { MarketFilters as Filters } from "@souq/domain";
import { t } from "@souq/i18n";
import type { Catalog } from "../../lib/catalog";
import { routes } from "../../lib/routes";
import { conditionOptions } from "../sell/wizard";
import { SubmitOnChange } from "./SubmitOnChange";
import styles from "./listings.module.css";

interface MarketFiltersProps {
  filters: Filters;
  catalog: Pick<Catalog, "categories">;
  showReset: boolean;
}

interface CompactSelectProps {
  id: string;
  name: string;
  label: string;
  first: string;
  options: readonly { value: string; label: string }[];
  value: string;
}

function CompactSelect({ id, name, label, first, options, value }: CompactSelectProps) {
  return (
    <div className={styles.compact}>
      <label htmlFor={id} className="visually-hidden">
        {label}
      </label>
      <select id={id} name={name} defaultValue={value} className={styles.compactSelect}>
        <option value="">{first}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function MarketFilters({ filters, catalog, showReset }: MarketFiltersProps) {
  return (
    <form
      role="search"
      action={routes.market}
      method="get"
      className={styles.filters}
      data-market-search=""
      aria-label={t("market.market.filtersTitle")}
    >
      {filters.q !== null && <input type="hidden" name="q" value={filters.q} />}
      <div className={styles.filterRow}>
        <CompactSelect
          id="market-category"
          name="category"
          label={t("market.market.category")}
          first={t("market.market.categoryAll")}
          options={catalog.categories.map((category) => ({
            value: category.key,
            label: category.label_ar,
          }))}
          value={filters.category ?? ""}
        />
        <CompactSelect
          id="market-condition"
          name="condition"
          label={t("market.market.condition")}
          first={t("market.market.conditionAll")}
          options={conditionOptions().map(({ value, label }) => ({ value, label }))}
          value={filters.condition ?? ""}
        />
        {/* The empty first option is the default order, «الأحدث». */}
        <CompactSelect
          id="market-sort"
          name="sort"
          label={t("market.market.sort")}
          first={t("market.market.sortOptions.newest")}
          options={[
            { value: "price_asc", label: t("market.market.sortOptions.price_asc") },
            { value: "price_desc", label: t("market.market.sortOptions.price_desc") },
          ]}
          value={filters.sort === "newest" ? "" : filters.sort}
        />
        <button type="submit" className={styles.applyButton}>
          {t("market.market.apply")}
        </button>
        {showReset && (
          <Link href={routes.market} className={styles.reset}>
            {t("market.market.reset")}
          </Link>
        )}
      </div>
      <SubmitOnChange />
    </form>
  );
}
