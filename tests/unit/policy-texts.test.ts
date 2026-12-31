// Task 7.8 (FR46, DEC118): the texts of the policy pages are complete and ready to publish.
import { describe, expect, it } from "vitest";
import { policyChanges, policyTexts, t, type PolicyBlock, type PolicyText } from "@souq/i18n";

const HIDDEN = /[\u200b-\u200f\u061c\u202a-\u202e\u2066-\u2069\ufeff]/;

function blockStrings(block: PolicyBlock): string[] {
  return [
    ...(block.p === undefined ? [] : [block.p]),
    ...(block.h === undefined ? [] : [block.h]),
    ...(block.ul ?? []),
    ...(block.ol ?? []),
    ...(block.table === undefined
      ? []
      : [...block.table.head, ...block.table.rows.flat(), ...(block.table.badges ?? [])]),
  ];
}

function strings(text: PolicyText): string[] {
  return [
    text.title,
    ...text.summary,
    ...text.sections.flatMap((s) => [s.title, ...s.blocks.flatMap(blockStrings)]),
  ];
}

const pages = Object.entries<PolicyText>(policyTexts);

describe("DEC118 the published policy texts", () => {
  it.each(pages)("%s: no draft marks, empty places, hidden characters or badge", (_name, text) => {
    for (const line of strings(text)) {
      expect(line.trim()).not.toBe("");
      expect(line).not.toMatch(HIDDEN);
      expect(line).toBe(line.normalize("NFC"));
      // The marks of plan/policies/ and any place left to fill, except the contact address.
      expect(line.replaceAll("{contact}", "")).not.toMatch(/[{}`]|\[8\.|\(\+\)/);
      // DEC116: no student badge.
      expect(line).not.toMatch(/شارة|البطاقة الجامعية/);
      // The contact is CONTACT_EMAIL, never written in the text.
      expect(line).not.toContain("@");
    }
  });

  it.each(pages)("%s: a summary of 3 to 5 lines, one key per block, unique anchors", (_n, text) => {
    expect(text.summary.length).toBeGreaterThanOrEqual(3);
    expect(text.summary.length).toBeLessThanOrEqual(5);
    const ids = text.sections.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const block of text.sections.flatMap((section) => section.blocks)) {
      expect(Object.values(block).filter((value) => value !== undefined)).toHaveLength(1);
      for (const row of block.table?.rows ?? [])
        expect(row).toHaveLength(block.table?.head.length ?? 0);
      if (block.table?.badges !== undefined)
        expect(block.table.badges).toHaveLength(block.table.rows.length);
    }
  });

  it("the anchors the footer links to exist (DEC118 b)", () => {
    expect(policyTexts.guidelines.sections.map((s) => s.id)).toContain("safety");
    expect(policyTexts.privacy.sections.map((s) => s.id)).toContain("contact");
  });

  it("the owner's facts: age, manager, places of the data and the prohibited list", () => {
    const terms = strings(policyTexts.terms).join("\n");
    const privacy = strings(policyTexts.privacy).join("\n");
    const guidelines = strings(policyTexts.guidelines).join("\n");
    expect(terms).toContain("إدارة سوق الجامعة");
    expect(terms).toContain("18 سنة");
    for (const place of [
      "ألمانيا",
      "هولندا",
      "الولايات المتحدة",
      "Cloudflare",
      "Backblaze",
      "Google",
      "GitHub",
    ])
      expect(privacy).toContain(place);
    // DEC121: the worker sends no email in the closed trial, so nothing promises one.
    expect(privacy).not.toContain("Resend");
    expect(`${privacy}\n${terms}`).not.toMatch(/يصلك (بهما )?بريد/);
    // Section 4.4 of the addendum.
    for (const item of [
      "حل الواجبات",
      "أسئلة الاختبارات",
      "الأدوية",
      "التبغ",
      "السجائر الإلكترونية",
      "الأسلحة",
      "أنظمة المملكة",
    ])
      expect(guidelines).toContain(item);
  });

  it("the same notice before the agreement on every page (the owner's review of 7.8)", () => {
    const title = "وافق على الشروط الجديدة أولاً";
    const body = "تجدها في صفحة حسابك، ثم تعود إلى هنا.";
    for (const area of ["myListings", "wanted", "sell"] as const) {
      expect(t(`${area}.blocked.TERMS_NOT_ACKNOWLEDGED.title`)).toBe(title);
      expect(t(`${area}.blocked.TERMS_NOT_ACKNOWLEDGED.body`)).toBe(body);
    }
    expect(t("notifications.page.blocked.TERMS_NOT_ACKNOWLEDGED")).toBe(title);
    expect(t("conversations.blocked.TERMS_NOT_ACKNOWLEDGED")).toBe(body);
    expect(t("favorites.blocked.TERMS_NOT_ACKNOWLEDGED")).toBe(body);
  });

  it("«ما الذي تغيّر» has one to three lines, and the guidelines have no version (DEC118 e, m)", () => {
    expect(policyChanges.length).toBeGreaterThanOrEqual(1);
    expect(policyChanges.length).toBeLessThanOrEqual(3);
    expect(policyTexts.guidelines.version).toBeUndefined();
    expect(policyTexts.terms.version).toBeDefined();
    expect(policyTexts.privacy.version).toBeDefined();
  });
});
