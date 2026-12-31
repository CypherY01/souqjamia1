// /account «حسابي» (task 3.5, plan/screens.md): API015 for the page itself, read on the server
// through app.me() (DEC77), never by a request from the server to its own API.
//   - A guest goes to the login page, a limited session to the new-password page (task 3.4), and
//     a restricted or deletion-pending account to /restricted (requireMemberPage).
//   - The private email, the name, the college and the join date, then links to the account
//     pages built so far (item 7): each later task adds its own.
//   - An unconfirmed email (confirmation on, DEC63) gets the resend form, and policy versions
//     published after signup get the acknowledgment form (API119, DEC69, item 8).
//   - Item ح (task m1): the email switches (API029) are the section #email here; the old
//     /account/notifications redirects to it (next.config.ts). An unconfirmed member, or one who
//     has not accepted new terms, sees why they cannot change (API029 refuses both). While the
//     worker sends no email (EMAIL_TRANSPORT=off, DEC121) the section is not shown.
import {
  Ban,
  ChevronLeft,
  Flag,
  HandCoins,
  Handshake,
  Heart,
  MessageCircle,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  UserPen,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { t, type MessageKey } from "@souq/i18n";
import { PolicyUpdate } from "../../components/account/PolicyUpdate";
import { ResendForm } from "../../components/auth/ResendForm";
import {
  EmailPreferences,
  type PreferencesBlocked,
} from "../../components/notifications/EmailPreferences";
import { Alert } from "../../components/ui/Alert";
import { DateText } from "../../components/ui/Display";
import { loadAccount } from "../../lib/account/me";
import { memberDenial } from "../../lib/auth/guards";
import { requireMemberPage } from "../../lib/auth/page";
import { currentPolicies } from "../../lib/auth/policies";
import { appDb } from "../../lib/db/app-client";
import { serverEnv, workerEmailOff } from "../../lib/env";
import { traceIdOf } from "../../lib/http/trace";
import { cx } from "../../lib/cx";
import { routes } from "../../lib/routes";
import styles from "./account.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("account.home.pageTitle") };

// Owner, m2 review item 11: «حذف الحساب» in the danger color, its text and its icon.
const SECTIONS: readonly {
  href: string;
  label: MessageKey;
  Icon: LucideIcon;
  danger?: boolean;
}[] = [
  { href: routes.account.profile, label: "account.home.sections.profile", Icon: UserPen },
  { href: routes.account.listings, label: "account.home.sections.listings", Icon: Store },
  { href: routes.account.wanted, label: "account.home.sections.wanted", Icon: Search },
  { href: routes.account.favorites, label: "account.home.sections.favorites", Icon: Heart },
  { href: routes.account.offers, label: "account.home.sections.offers", Icon: HandCoins },
  { href: routes.account.deals, label: "account.home.sections.deals", Icon: Handshake },
  { href: routes.account.whatsapp, label: "account.home.sections.whatsapp", Icon: MessageCircle },
  { href: routes.account.blocks, label: "account.home.sections.blocks", Icon: Ban },
  { href: routes.account.reports, label: "account.home.sections.reports", Icon: Flag },
  { href: routes.account.security, label: "account.home.sections.security", Icon: ShieldCheck },
  {
    href: routes.account.delete,
    label: "account.home.sections.delete",
    Icon: Trash2,
    danger: true,
  },
];

export default async function AccountPage() {
  const auth = await requireMemberPage(routes.account.home);
  const traceId = traceIdOf(await headers());
  const db = appDb();
  const { me, joinedAt, state } = await loadAccount(
    db,
    auth.identity,
    traceId,
    serverEnv().NEXT_PUBLIC_SUPABASE_URL,
  );
  const denial = memberDenial(state);
  const policies = denial === "TERMS_NOT_ACKNOWLEDGED" ? await currentPolicies(db, traceId) : null;
  const emailBlocked: PreferencesBlocked | null =
    denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED" ? denial : null;

  return (
    <div className={styles.page}>
      <h1>{t("account.home.pageTitle")}</h1>

      {denial === "EMAIL_NOT_CONFIRMED" && (
        <div className={styles.notice}>
          <Alert variant="warning" title={t("account.home.confirmEmail.title")}>
            <p>{t("account.home.confirmEmail.body")}</p>
          </Alert>
          <ResendForm siteKey={serverEnv().NEXT_PUBLIC_TURNSTILE_SITE_KEY} email={me.email} />
        </div>
      )}

      {policies !== null && (
        <div className={styles.notice}>
          <PolicyUpdate
            terms={{ version: policies.terms.version, path: policies.terms.path }}
            privacy={{ version: policies.privacy.version, path: policies.privacy.path }}
          />
        </div>
      )}

      <section className={styles.section} aria-labelledby="account-details-title">
        <h2 id="account-details-title">{t("account.home.details.title")}</h2>
        <dl className={styles.details}>
          <div>
            <dt>{t("account.home.details.name")}</dt>
            <dd>
              <bdi>{me.display_name}</bdi>
            </dd>
          </div>
          <div>
            <dt>{t("account.home.details.email")}</dt>
            <dd>
              <bdi dir="ltr">{me.email}</bdi>
            </dd>
          </div>
          <div>
            <dt>{t("account.home.details.college")}</dt>
            <dd>
              {me.college === null ? (
                t("account.home.details.noCollege")
              ) : (
                <bdi>{me.college.label_ar}</bdi>
              )}
            </dd>
          </div>
          <div>
            <dt>{t("account.home.details.joined")}</dt>
            <dd>
              <DateText value={joinedAt} />
            </dd>
          </div>
        </dl>
      </section>

      {!workerEmailOff(serverEnv()) && (
        <section id="email" className={styles.section} aria-labelledby="account-email-title">
          <h2 id="account-email-title">{t("notifications.preferences.title")}</h2>
          <EmailPreferences
            initial={{ groups: me.preferences.email_groups, version: me.preferences.version }}
            blocked={emailBlocked}
          />
        </section>
      )}

      <nav className={styles.section} aria-labelledby="account-sections-title">
        <h2 id="account-sections-title">{t("account.home.sections.title")}</h2>
        {/* Owner, m2 item b: rows like a phone's settings list: an icon at the start, the name, an
            arrow at the end (ChevronLeft points forward in RTL), no underline, a comfortable target. */}
        <ul className={styles.links}>
          {SECTIONS.map(({ href, label, Icon, danger = false }) => (
            <li key={href}>
              <Link className={cx(styles.row, danger && styles.rowDanger)} href={href}>
                <Icon size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
                <span className={styles.rowLabel}>{t(label)}</span>
                <ChevronLeft
                  className={styles.chevron}
                  size={18}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  focusable="false"
                />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
