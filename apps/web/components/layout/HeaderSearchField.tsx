"use client";

// Owner, m2 review item 2: the header's search box is the same on every page, and on /market it
// is the market's search itself: it shows the current text and keeps the chosen filters (hidden
// fields, the chosen ones only, item 9). Read from the URL, so the server renders it filled on
// /market (a dynamic page) and it works without JavaScript; keyed by the text, so a navigation
// to another search shows the new text.
import { usePathname, useSearchParams } from "next/navigation";
import { routes } from "../../lib/routes";

const KEPT_FILTERS = ["category", "condition", "sort"] as const;

interface HeaderSearchFieldProps {
  id: string;
  className: string | undefined;
  placeholder: string;
}

export function HeaderSearchField(props: HeaderSearchFieldProps) {
  const pathname = usePathname();
  const params = useSearchParams();
  const onMarket = pathname === routes.market;
  const q = onMarket ? (params.get("q") ?? "") : "";
  return (
    <>
      <SearchInput key={q} {...props} value={q} />
      {onMarket &&
        KEPT_FILTERS.map((name) => {
          const value = params.get(name);
          return value === null || value === "" ? null : (
            <input key={name} type="hidden" name={name} value={value} />
          );
        })}
    </>
  );
}

/** The box alone: the Suspense fallback of HeaderSearchField renders it empty. */
export function SearchInput({
  id,
  className,
  placeholder,
  value = "",
}: HeaderSearchFieldProps & { value?: string }) {
  return (
    <input
      id={id}
      type="search"
      name="q"
      className={className}
      placeholder={placeholder}
      defaultValue={value}
      data-header-search=""
    />
  );
}
