// The search and filters of /wanted (task 4.6, FR25): a GET form, so it works without JavaScript
// and every filter lives in the URL. It never carries the cursor, so applying it shows the first
// page. «إعادة ضبط» is a link to /wanted. A form that works without JavaScript keeps a plain
// Button (task 4.0).
import Link from "next/link";
import type { WantedFilters as Filters } from "@souq/domain";
import { t } from "@souq/i18n";
import type { Catalog } from "../../lib/catalog";
import { routes } from "../../lib/routes";
import { Button } from "../ui/Button";
import { Checkbox, Select, TextField } from "../ui/Field";
import styles from "./wanted.module.css";

interface WantedFiltersProps {
  filters: Filters;
  catalog: Pick<Catalog, "categories" | "meeting_points">;
}

export function WantedFilters({ filters, catalog }: WantedFiltersProps) {
  const filtered =
    filters.q !== null ||
    filters.category !== null ||
    filters.location !== null ||
    filters.urgent !== null;
  return (
    <form role="search" action={routes.wanted} method="get" className={styles.filters}>
      <div className={styles.searchRow}>
        <TextField
          id="wanted-filter-q"
          name="q"
          type="search"
          label={t("wanted.list.q")}
          hint={t("wanted.list.qHint")}
          defaultValue={filters.q ?? ""}
          optional
          optionalMark={false}
          autoComplete="off"
        />
        <Button type="submit">{t("wanted.list.apply")}</Button>
      </div>
      <div className={styles.filterGrid}>
        <Select
          id="wanted-filter-category"
          name="category"
          label={t("wanted.list.category")}
          placeholder={t("wanted.list.categoryAll")}
          options={catalog.categories.map((category) => ({
            value: category.key,
            label: category.label_ar,
          }))}
          defaultValue={filters.category ?? ""}
          optional
          optionalMark={false}
        />
        {catalog.meeting_points.length > 0 && (
          <Select
            id="wanted-filter-location"
            name="location"
            label={t("wanted.list.location")}
            placeholder={t("wanted.list.locationAll")}
            options={catalog.meeting_points.map((point) => ({
              value: point.id,
              label: point.label_ar,
            }))}
            defaultValue={filters.location ?? ""}
            optional
            optionalMark={false}
          />
        )}
        <Checkbox
          id="wanted-filter-urgent"
          name="urgent"
          value="true"
          label={t("wanted.list.urgentOnly")}
          defaultChecked={filters.urgent === true}
        />
      </div>
      {filtered && (
        <p className={styles.intro}>
          <Link href={routes.wanted} className={styles.reset}>
            {t("wanted.list.reset")}
          </Link>
        </p>
      )}
    </form>
  );
}
