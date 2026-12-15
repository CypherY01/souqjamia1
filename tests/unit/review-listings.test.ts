// Task 4.3, owner condition on item 9: pnpm review:listings writes to the local Supabase only
// (localhost or 127.0.0.1) and stops with a clear message otherwise, before any connection.
import { describe, expect, it, vi } from "vitest";
import { countChars } from "@souq/domain";
import {
  REVIEW_BUYER_EMAIL,
  REVIEW_LISTINGS,
  REVIEW_MESSAGES,
  REVIEW_SHAPES,
  REVIEW_WANTED,
  seedReviewConversation,
  seedReviewMessages,
  seedReviewListings,
  seedReviewDeals,
  seedReviewLoad,
  setReviewBuyerPassword,
  reviewAvatarPresent,
  type ReviewDeps,
} from "../../scripts/review-listings.ts";
import { assertReviewTarget, NotLocalTargetError } from "../../scripts/review-target.ts";

const LOCAL_API = "http://127.0.0.1:54321";
const LOCAL_DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

function recordingDeps(): ReviewDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    connect: vi.fn((url: string) => {
      calls.push(`connect ${url}`);
      return Promise.reject(new Error("must not connect"));
    }),
    fetch: vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(`fetch ${url}`);
      return Promise.reject(new Error("must not fetch"));
    }),
  };
}

describe("review:listings runs on the local Supabase only (owner condition on task 4.3, item 9)", () => {
  it("accepts localhost and 127.0.0.1, for the API and the database", () => {
    expect(() => {
      assertReviewTarget(LOCAL_API, "API");
    }).not.toThrow();
    expect(() => {
      assertReviewTarget("http://localhost:54321", "API");
    }).not.toThrow();
    expect(() => {
      assertReviewTarget(LOCAL_DB, "DB");
    }).not.toThrow();
    expect(() => {
      assertReviewTarget("postgresql://postgres:postgres@localhost:54322/postgres", "DB");
    }).not.toThrow();
  });

  it.each([
    "https://abcdefghijklmnop.supabase.co",
    "postgresql://postgres:secret@db.abcdefghijklmnop.supabase.co:5432/postgres",
    "http://127.0.0.1.example.test:54321",
    "http://localhost.example.test:54321",
    "http://[::1]:54321",
    "http://10.0.0.5:54321",
    "not a url",
  ])("refuses %s with a clear message", (url) => {
    expect(() => {
      assertReviewTarget(url, "عنوان Supabase");
    }).toThrow(NotLocalTargetError);
    expect(() => {
      assertReviewTarget(url, "عنوان Supabase");
    }).toThrow(/Supabase المحلي فقط \(localhost أو 127\.0\.0\.1\).*فتوقف السكربت ولم يكتب شيئاً/);
  });

  it("stops before any connection when the API is not local", async () => {
    const deps = recordingDeps();
    await expect(
      seedReviewListings(
        { apiUrl: "https://abcdefghijklmnop.supabase.co", secretKey: "x", dbUrl: LOCAL_DB },
        deps,
      ),
    ).rejects.toThrow(NotLocalTargetError);
    expect(deps.calls).toEqual([]);
  });

  it("stops before any connection when the database is not local", async () => {
    const deps = recordingDeps();
    await expect(
      seedReviewListings(
        {
          apiUrl: LOCAL_API,
          secretKey: "x",
          dbUrl: "postgresql://postgres:secret@db.abcdefghijklmnop.supabase.co:5432/postgres",
        },
        deps,
      ),
    ).rejects.toThrow(/عنوان القاعدة يشير إلى db\.abcdefghijklmnop\.supabase\.co/);
    expect(deps.calls).toEqual([]);
  });

  // Task 5.1, owner item j: the review conversation follows the same rule.
  it("the review conversation stops before any connection when the API is not local", async () => {
    const deps = recordingDeps();
    await expect(
      seedReviewConversation(
        { apiUrl: "https://abcdefghijklmnop.supabase.co", secretKey: "x", dbUrl: LOCAL_DB },
        deps,
      ),
    ).rejects.toThrow(NotLocalTargetError);
    expect(deps.calls).toEqual([]);
    expect(REVIEW_BUYER_EMAIL.endsWith("@souqjamia1.test")).toBe(true);
  });

  // Owner, m2 review: the review buyer's password and the busy review data follow the same rule.
  it("the review buyer's password and the m2 review data stop before any connection when not local", async () => {
    const remote = {
      apiUrl: "https://abcdefghijklmnop.supabase.co",
      secretKey: "x",
      dbUrl: LOCAL_DB,
    };
    const deps = recordingDeps();
    await expect(setReviewBuyerPassword(remote, "not-a-real-password", deps)).rejects.toThrow(
      NotLocalTargetError,
    );
    await expect(
      seedReviewLoad(remote, "00000000-0000-4000-8000-000000000001", deps),
    ).rejects.toThrow(NotLocalTargetError);
    // Task 6.1: the review deals too.
    await expect(seedReviewDeals(remote, deps)).rejects.toThrow(NotLocalTargetError);
    expect(deps.calls).toEqual([]);
  });

  // Task 5.2: the review messages follow the same rule, and are clearly fake.
  it("the review messages stop before any connection when the database is not local", async () => {
    const deps = recordingDeps();
    await expect(
      seedReviewMessages(
        {
          apiUrl: LOCAL_API,
          secretKey: "x",
          dbUrl: "postgresql://postgres:x@db.abcdefghijklmnop.supabase.co:5432/postgres",
        },
        "00000000-0000-4000-8000-000000000001",
        deps,
      ),
    ).rejects.toThrow(NotLocalTargetError);
    expect(deps.calls).toEqual([]);
    for (const body of REVIEW_MESSAGES) expect(body).toMatch(/تجريبية/);
  });

  it("has about twenty clearly fake listings within the listing rules", () => {
    expect(REVIEW_LISTINGS.length).toBe(20);
    for (const item of REVIEW_LISTINGS) {
      expect(item.title).toMatch(/تجريبي/);
      expect(countChars(item.title)).toBeGreaterThanOrEqual(5);
      expect(countChars(item.title)).toBeLessThanOrEqual(100);
      // BR08: a free item is not negotiable.
      if (item.priceMinor === 0) expect(item.negotiable).toBe(false);
    }
  });

  // DEC98: whole riyals only (CHECK listing_price_whole_riyals and the wanted budget's); a
  // 2,500.50 price stopped pnpm review:listings on a fresh database in the m2 review.
  it("DEC98 every review price and budget is whole riyals", () => {
    for (const item of [...REVIEW_LISTINGS, ...REVIEW_SHAPES])
      expect(item.priceMinor % 100).toBe(0);
    for (const item of REVIEW_WANTED) expect((item.budgetMinor ?? 0) % 100).toBe(0);
  });
});

describe("owner review of 6.1 item 1: review:listings checks the avatar files for real", () => {
  const stack = { apiUrl: LOCAL_API, dbUrl: LOCAL_DB, secretKey: "unused" };
  const mediaId = "00000000-0000-4000-8000-000000000001";

  function answering(missing: string | null): ReviewDeps & { urls: string[] } {
    const urls: string[] = [];
    return {
      urls,
      connect: vi.fn(() => Promise.reject(new Error("must not connect"))),
      fetch: vi.fn<typeof fetch>((input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        urls.push(`${init?.method ?? "GET"} ${url}`);
        const status = missing !== null && url.endsWith(`/${missing}.webp`) ? 400 : 200;
        return Promise.resolve(new Response(null, { status }));
      }),
    };
  }

  it("asks Storage's public address for each public copy and finds them present", async () => {
    const deps = answering(null);
    await expect(reviewAvatarPresent(stack, mediaId, deps)).resolves.toBe(true);
    expect(deps.urls).toEqual(
      ["w150", "w600", "w1200"].map(
        (variant) =>
          `HEAD ${LOCAL_API}/storage/v1/object/public/media-public/${mediaId}/${variant}.webp`,
      ),
    );
  });

  it("reports a missing w150 so the script uploads the files again", async () => {
    await expect(reviewAvatarPresent(stack, mediaId, answering("w150"))).resolves.toBe(false);
  });
});
