// /terms (task 7.8, FR46, DEC118): components/policies/PolicyPage.tsx.
import type { Metadata } from "next";
import { policyTexts } from "@souq/i18n";
import { PolicyPage } from "../../components/policies/PolicyPage";

export const metadata: Metadata = { title: policyTexts.terms.title };

export default function TermsPage() {
  return <PolicyPage name="terms" />;
}
