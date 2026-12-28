// Task 7.8 (FR46, DEC118): /terms, /privacy and /guidelines. The title, the date and the version,
// the summary, the contents, the text, then the other two pages. The text is part of the site,
// so the page needs no session, no database and no JavaScript, and a restricted member reads it
// too. The contents are folded (a native <details>) below 80rem and stay beside the text above.
import Link from "next/link";
import { formatDate, policyTexts, t, type PolicyName, type PolicyText } from "@souq/i18n";
import { serverEnv } from "../../lib/env";
import { routes } from "../../lib/routes";
import { PolicyBlocks } from "./PolicyBlocks";
import styles from "./policies.module.css";

const NAMES: readonly PolicyName[] = ["terms", "privacy", "guidelines"];

function Contents({ text }: { text: PolicyText }) {
  return (
    <ul className={styles.contentsList}>
      {text.sections.map((section) => (
        <li key={section.id}>
          <a href={`#${section.id}`}>{section.title}</a>
        </li>
      ))}
    </ul>
  );
}

export function PolicyPage({ name }: { name: PolicyName }) {
  const text = policyTexts[name];
  const contact = serverEnv().CONTACT_EMAIL;
  const date = formatDate(text.effectiveAt);
  return (
    <div className={styles.page}>
      <nav className={styles.side} aria-labelledby="policy-contents">
        <h2 id="policy-contents">{t("policies.contents")}</h2>
        <Contents text={text} />
      </nav>
      <article className={styles.text} data-policy={name}>
        <h1>{text.title}</h1>
        <p className={styles.meta}>
          {text.version === undefined ? (
            <span>{t("policies.updated", { date })}</span>
          ) : (
            <>
              <span>{t("policies.effective", { date })}</span>
              <span>
                {t("policies.version")} <bdi dir="ltr">{text.version}</bdi>
              </span>
            </>
          )}
        </p>
        <section className={styles.summary} aria-labelledby="policy-summary">
          <h2 id="policy-summary">{t("policies.summary")}</h2>
          <ul>
            {text.summary.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
        <details className={styles.fold} data-policy-contents="">
          <summary>{t("policies.contents")}</summary>
          <Contents text={text} />
        </details>
        {text.sections.map((section) => (
          <section key={section.id} aria-labelledby={section.id} className={styles.section}>
            <h2 id={section.id}>{section.title}</h2>
            <PolicyBlocks blocks={section.blocks} contact={contact} />
          </section>
        ))}
        <nav className={styles.others} aria-label={t("policies.others")}>
          {NAMES.filter((other) => other !== name).map((other) => (
            <Link key={other} href={routes[other]}>
              {policyTexts[other].title}
            </Link>
          ))}
        </nav>
      </article>
    </div>
  );
}
