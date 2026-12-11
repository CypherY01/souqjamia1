// Footer (chapter 02, plan/screens.md): description and the market links. No contribution link
// (DEC31). DEC103: the policy and help links are hidden until their pages exist (task 7.8).
import Link from "next/link";
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import styles from "./SiteFooter.module.css";

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <section className={styles.about} aria-labelledby="footer-about">
          <h2 id="footer-about" className={styles.heading}>
            {t("layout.footer.aboutHeading")}
          </h2>
          <p>{t("common.app.description")}</p>
        </section>
        {/* DEC103: links whose pages are not built yet are hidden, so no link opens a 404: how it
            works, safety, privacy, terms, community guidelines and contact come back with their
            pages in task 7.8 (plan/phase-1.md). */}
        <nav aria-label={t("layout.footer.label")} className={styles.groups}>
          <section aria-labelledby="footer-market">
            <h2 id="footer-market" className={styles.heading}>
              {t("layout.footer.marketHeading")}
            </h2>
            <ul className={styles.list}>
              <li>
                <Link href={routes.market}>{t("layout.footer.market")}</Link>
              </li>
              <li>
                <Link href={routes.wanted}>{t("layout.footer.wanted")}</Link>
              </li>
              <li>
                <Link href={routes.sell}>{t("layout.footer.sell")}</Link>
              </li>
            </ul>
          </section>
        </nav>
      </div>
    </footer>
  );
}
