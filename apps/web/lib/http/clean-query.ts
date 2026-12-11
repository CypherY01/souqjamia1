// Owner, m2 review item 9: the market and wanted filter forms are GET forms that work without
// JavaScript, so an unchosen select sends an empty value (?q=&category=&sort=). The proxy answers
// such a GET with a redirect to the same page without the empty values, so every link carries the
// chosen filters only. With JavaScript the form builds the clean URL itself (SubmitOnChange).
import { routes } from "../routes.ts";

const FILTER_PAGES: ReadonlySet<string> = new Set([routes.market, routes.wanted]);

/** The clean URL to redirect to, or null when there is nothing to remove. */
export function cleanFilterUrl(method: string, url: URL): URL | null {
  if (method !== "GET" && method !== "HEAD") return null;
  if (!FILTER_PAGES.has(url.pathname)) return null;
  const kept = new URLSearchParams();
  let removed = false;
  for (const [name, value] of url.searchParams) {
    if (value.trim() === "") removed = true;
    else kept.append(name, value);
  }
  if (!removed) return null;
  const clean = new URL(url);
  clean.search = kept.toString();
  return clean;
}
