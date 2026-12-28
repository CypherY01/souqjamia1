// Task 7.8 (DEC118 a): the texts of the policy pages, structured (paragraphs, lists, tables), one
// file per page. The version and the date of the terms and the privacy policy equal the row in
// force in public.policy_version (tests/integration/policy-pages.test.ts): a change of meaning is
// a new version here, a migration that publishes it, and new lines in changes.json (DEC118 d, e).
// A wording fix changes the text only. plan/policies/ keeps the approved text with its marks.
//
// Inline marks in a text: **strong**, [label](address) and {contact} (CONTACT_EMAIL).
import changes from "./ar/policies/changes.json" with { type: "json" };
import guidelines from "./ar/policies/guidelines.json" with { type: "json" };
import privacy from "./ar/policies/privacy.json" with { type: "json" };
import terms from "./ar/policies/terms.json" with { type: "json" };

/** Exactly one of the keys is set. */
export interface PolicyBlock {
  readonly p?: string | undefined;
  /** A small title inside a section. */
  readonly h?: string | undefined;
  readonly ul?: readonly string[] | undefined;
  readonly ol?: readonly string[] | undefined;
  readonly table?:
    | {
        readonly head: readonly string[];
        readonly rows: readonly (readonly string[])[];
        /** One short word per row, shown on a phone in place of the last column. */
        readonly badges?: readonly string[] | undefined;
      }
    | undefined;
}

export interface PolicySection {
  /** The anchor: #safety and #contact are linked from the footer. */
  readonly id: string;
  readonly title: string;
  readonly blocks: readonly PolicyBlock[];
}

export interface PolicyText {
  readonly title: string;
  /** Absent for the guidelines: no version and no acknowledgment (DEC118 m). */
  readonly version?: string | undefined;
  readonly effectiveAt: string;
  readonly summary: readonly string[];
  readonly sections: readonly PolicySection[];
}

export const policyTexts = {
  terms: terms satisfies PolicyText as PolicyText,
  privacy: privacy satisfies PolicyText as PolicyText,
  guidelines: guidelines satisfies PolicyText as PolicyText,
} as const;

export type PolicyName = keyof typeof policyTexts;

/** «ما الذي تغيّر» in the acknowledgment form: one to three lines about the version in force. */
export const policyChanges: readonly string[] = changes;
