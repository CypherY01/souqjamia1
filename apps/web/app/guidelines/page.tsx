// /guidelines (task 7.8, FR46, DEC118): components/policies/PolicyPage.tsx.
import type { Metadata } from "next";
import { policyTexts } from "@souq/i18n";
import { PolicyPage } from "../../components/policies/PolicyPage";

export const metadata: Metadata = { title: policyTexts.guidelines.title };

export default function GuidelinesPage() {
  return <PolicyPage name="guidelines" />;
}
