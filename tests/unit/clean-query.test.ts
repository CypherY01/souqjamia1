// Owner, m2 review item 9: filter links carry the chosen values only.
import { describe, expect, it } from "vitest";
import { cleanFilterUrl } from "../../apps/web/lib/http/clean-query.ts";

const at = (path: string) => new URL(path, "http://localhost:3000");

describe("cleanFilterUrl (owner, m2 review item 9)", () => {
  it("drops the empty values of a market link", () => {
    expect(
      cleanFilterUrl("GET", at("/market?q=&category=books_study&condition=&sort="))?.search,
    ).toBe("?category=books_study");
  });

  it("an all-empty market link becomes /market", () => {
    const clean = cleanFilterUrl("GET", at("/market?q=&category=&condition=&sort="));
    expect(clean?.pathname).toBe("/market");
    expect(clean?.search).toBe("");
  });

  it("keeps a clean link as it is, and the wanted page is cleaned too", () => {
    expect(cleanFilterUrl("GET", at("/market?q=book&sort=price_asc"))).toBeNull();
    expect(cleanFilterUrl("GET", at("/wanted?q=&category=x"))?.search).toBe("?category=x");
  });

  it("leaves other pages and other methods alone", () => {
    expect(cleanFilterUrl("GET", at("/messages?q="))).toBeNull();
    expect(cleanFilterUrl("POST", at("/market?q="))).toBeNull();
  });
});
