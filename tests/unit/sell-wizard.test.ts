// Task 4.2 (FR16 to FR20, BR06, BR08, DEC96, section 6.3): the wizard's rules per step and its
// payload (apps/web/components/sell/wizard.ts), and the restored uploads (followUpload, TC33).
// Task m1: DEC97 (no image needed), DEC98 (whole riyals), item د («مجاني») and DEC100 (the
// fields «انشر مثله» copies).
import { describe, expect, it } from "vitest";
import type { ApiClient, ApiResult } from "../../apps/web/lib/client/api.ts";
import { followUpload, type UploadState } from "../../apps/web/lib/client/upload.ts";
import { SELL_STEPS } from "@souq/domain";
import {
  buildPayload,
  controlIdOf,
  EMPTY_FIELDS,
  fieldErrorText,
  fieldsFromListing,
  stepErrors,
  type SellCatalog,
} from "../../apps/web/components/sell/wizard.ts";

const catalog: SellCatalog = {
  categories: [{ id: "cat-1", label: "الكتب والدراسة" }],
};

const ready = [
  { phase: "ready", uploadId: "m1" },
  { phase: "ready", uploadId: "m2" },
];

const fields = {
  ...EMPTY_FIELDS,
  title: "  مكتب خشبي  ",
  description: "مكتب بحالة جيدة\r\nمع درج",
  categoryId: "cat-1",
  condition: "good",
  priceText: "٣٥٠",
  negotiable: true,
};

describe("FR16: each step checks its own fields before Next", () => {
  it("TC07 DEC97 step 1 takes no image to ten images, all ready", () => {
    expect(stepErrors(1, fields, [], catalog)).toEqual({});
    const eleven = Array.from({ length: 11 }, (_, index) => ({
      phase: "ready",
      uploadId: `m${String(index)}`,
    }));
    expect(stepErrors(1, fields, eleven, catalog).media_ids).toBe("10 صور على الأكثر.");
    expect(
      stepErrors(1, fields, [{ phase: "processing", uploadId: "m1" }], catalog).media_ids,
    ).toBe("انتظر حتى تجهز كل الصور، أو احذف الصورة التي لم تُقبل.");
    expect(stepErrors(1, fields, ready, catalog)).toEqual({});
  });

  it("FR18 BR04 step 2 needs the title, an offered category, one of five conditions and the description", () => {
    expect(stepErrors(2, fields, ready, catalog)).toEqual({});
    const errors = stepErrors(
      2,
      { ...fields, title: "قق", categoryId: "gone", condition: "broken", description: "" },
      ready,
      catalog,
    );
    expect(errors).toEqual({
      title: "العنوان قصير. اكتب 5 أحرف على الأقل.",
      category_id: "اختر الفئة.",
      condition: "اختر حالة الغرض.",
      description: "اكتب وصفاً للغرض.",
    });
  });

  it("TC08 DEC98 step 3 takes 0 to 50,000 whole riyals, and a free item is not negotiable", () => {
    expect(stepErrors(3, fields, ready, catalog)).toEqual({});
    for (const priceText of ["0", "1", "50000"]) {
      expect(stepErrors(3, { ...fields, priceText, negotiable: false }, ready, catalog)).toEqual(
        {},
      );
    }
    expect(stepErrors(3, { ...fields, priceText: "50001" }, ready, catalog)).toEqual({
      price_minor: "السعر 50,000 ريال على الأكثر.",
    });
    for (const priceText of ["50000.5", "0.99"]) {
      expect(stepErrors(3, { ...fields, priceText }, ready, catalog).price_minor).toBe(
        "السعر بالريال الصحيح، بلا كسور ولا فاصلة.",
      );
    }
    expect(stepErrors(3, { ...fields, priceText: "0", negotiable: true }, ready, catalog)).toEqual({
      is_negotiable: "التفاوض غير متاح لغرض مجاني.",
    });
  });

  it("item د «مجاني» is price 0, not negotiable, whatever is typed under it", () => {
    const free = { ...fields, free: true, priceText: "12.5", negotiable: true };
    expect(stepErrors(3, free, ready, catalog)).toEqual({});
    expect(buildPayload(free, ready)).toMatchObject({ price_minor: 0, is_negotiable: false });
    // Unchecked, the amount and the choice under it are back as they were.
    expect(buildPayload({ ...free, free: false, priceText: "350" }, ready)).toMatchObject({
      price_minor: 35_000,
      is_negotiable: true,
    });
  });

  it("DEC96 four steps: the place step is gone and the review (step 4) checks nothing more", () => {
    expect(SELL_STEPS).toEqual([1, 2, 3, 4]);
    expect(stepErrors(4, fields, ready, catalog)).toEqual({});
  });
});

describe("the payload is the contract's ListingInput", () => {
  it("FR19 DEC96 the text is normalized, the price in halalas, no place", () => {
    expect(buildPayload(fields, ready)).toEqual({
      title: "مكتب خشبي",
      description: "مكتب بحالة جيدة\nمع درج",
      category_id: "cat-1",
      condition: "good",
      price_minor: 35_000,
      is_negotiable: true,
      media_ids: ["m1", "m2"],
    });
    expect(buildPayload({ ...fields, priceText: "0" }, ready)?.is_negotiable).toBe(false);
    expect(buildPayload(fields, [{ phase: "uploading", uploadId: null }])).toBeNull();
  });

  it("TC07 DEC97 a listing without images has an empty media_ids", () => {
    expect(buildPayload(fields, [])?.media_ids).toEqual([]);
  });
});

describe("DEC100 «انشر مثله»: the fields of the copy", () => {
  const source = {
    title: "مكتب خشبي مباع",
    description: "مكتب بحالة جيدة مع درج",
    category: { id: "cat-1" },
    condition: "good",
    price_minor: 35_000,
    is_negotiable: true,
  };

  it("DEC100 the text, category, condition, price and negotiability, no images", () => {
    expect(fieldsFromListing(source)).toEqual({
      title: "مكتب خشبي مباع",
      description: "مكتب بحالة جيدة مع درج",
      categoryId: "cat-1",
      condition: "good",
      priceText: "350",
      free: false,
      negotiable: true,
    });
    expect(buildPayload(fieldsFromListing(source), [])).toMatchObject({
      price_minor: 35_000,
      is_negotiable: true,
      media_ids: [],
    });
  });

  it("DEC100 a free listing is copied as «مجاني»", () => {
    expect(fieldsFromListing({ ...source, price_minor: 0, is_negotiable: false })).toMatchObject({
      priceText: "",
      free: true,
      negotiable: false,
    });
  });
});

describe("section 6.3: the server's field errors in the wizard's words", () => {
  it("known codes have their text, an unknown one a general line, never the code", () => {
    expect(fieldErrorText("category_id", "unavailable")).toBe(
      "هذه الفئة لم تعد متاحة. اختر غيرها.",
    );
    expect(fieldErrorText("price_minor", "too_big")).toBe("السعر 50,000 ريال على الأكثر.");
    expect(fieldErrorText("media_ids", "too_big")).toBe("10 صور على الأكثر.");
    expect(fieldErrorText("condition", "invalid_value")).toBe("اختر حالة الغرض.");
    expect(fieldErrorText("title", "made_up")).toBe("راجع هذا الحقل.");
    expect(controlIdOf("condition", "new_boxed")).toBe("sell-condition-new_boxed");
  });
});

describe("TC33: an upload kept in the draft is asked again", () => {
  function api(answers: ApiResult<unknown>[]): ApiClient {
    return {
      request: () => Promise.resolve((answers.shift() ?? answers[0]) as never),
      resetCsrfToken: () => undefined,
    };
  }
  const upload = (status: string, extra: Record<string, unknown> = {}): ApiResult<unknown> => ({
    ok: true,
    status: 200,
    location: null,
    data: { id: "m1", status, rejection_reason: null, preview: null, expires_at: null, ...extra },
  });
  const deps = (answers: ApiResult<unknown>[]) => ({
    api: api(answers),
    sleep: () => Promise.resolve(),
  });
  const states = (): { list: UploadState[]; on: (state: UploadState) => void } => {
    const list: UploadState[] = [];
    return { list, on: (state) => list.push(state) };
  };

  it("a ready one comes back with a fresh preview", async () => {
    const seen = states();
    const last = await followUpload(
      "m1",
      seen.on,
      deps([upload("ready", { preview: { url: "https://x/p", expires_at: "z" } })]),
    );
    expect(last).toMatchObject({ phase: "ready", uploadId: "m1", previewUrl: "https://x/p" });
  });

  it("RET01 a deleted, unknown, never-sent or past-expiry one is expired, and asks for the file again", async () => {
    const notFound: ApiResult<unknown> = {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      fieldErrors: [],
      retryAfter: null,
      traceId: null,
    };
    for (const answer of [
      upload("deleted"),
      notFound,
      upload("pending"),
      upload("ready", { expires_at: "2026-01-01T00:00:00.000Z" }),
    ]) {
      const last = await followUpload(
        "m1",
        () => undefined,
        deps([answer]),
        () => Date.parse("2026-11-24T00:00:00.000Z"),
      );
      expect(last.phase).toBe("expired");
    }
  });

  it("a processing one is followed until the worker decides", async () => {
    const seen = states();
    const last = await followUpload(
      "m1",
      seen.on,
      deps([upload("processing"), upload("rejected", { rejection_reason: "corrupt" })]),
    );
    expect(last).toMatchObject({ phase: "rejected", reason: "corrupt" });
    expect(seen.list.map((state) => state.phase)).toEqual(["processing", "rejected"]);
  });
});
