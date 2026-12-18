// Shared navigation (chapter 02, plan/screens.md). In Arabic the logo is on the right, then
// search and the main links. No contribution link and no language switch (DEC30, DEC31).
// The layout shows the member variant for an ordinary session (task 3.1), the visitor otherwise.
// DEC103 (task m2, item ق10): messages, notifications and favorites are icon links beside the
// menu, visible at every width; each keeps its name for screen readers (visually hidden text,
// not aria-label, so the unread count inside the notifications link is read too).
import { Bell, ChevronDown, Heart, Menu, MessageCircle, Plus, Search, User } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { t } from "@souq/i18n";
import { routes } from "../../lib/routes";
import { SignOutButton } from "../auth/SignOutButton";
import { iconButtonClassName, LinkButton } from "../ui/Button";
import { NotificationCount } from "../realtime/NotificationCount";
import { Disclosure } from "./Disclosure";
import { HeaderSearchField, SearchInput } from "./HeaderSearchField";
import styles from "./SiteHeader.module.css";

export interface HeaderMember {
  /** Task 4.7: «ملفي العام» links to the member's public profile. */
  id: string;
  name: string;
  college?: string;
  unreadNotifications: number;
  /** Task 5.4: member access (no denial), so Realtime connects. */
  active?: boolean;
  /** Task 7.1 (DEC109 h): an owner or moderator sees «لوحة الإدارة» in the menu. */
  staff?: boolean;
}

interface SiteHeaderProps {
  member?: HeaderMember | null;
  /** Distinct names and ids when a second header is shown, as in the /dev/ui preview. */
  navLabel?: string;
  idPrefix?: string;
  /** The /dev/ui preview: the sign-out button there sends nothing. */
  preview?: boolean;
}

export function SiteHeader({
  member = null,
  navLabel = t("layout.header.navLabel"),
  idPrefix = "site",
  preview = false,
}: SiteHeaderProps) {
  const searchId = `${idPrefix}-search`;
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link href={routes.home} className={styles.logo} aria-label={t("layout.header.logoLabel")}>
          {t("common.app.name")}
        </Link>

        {member !== null && <QuickLinks member={member} />}

        <form role="search" action={routes.market} method="get" className={styles.search}>
          <label htmlFor={searchId} className="visually-hidden">
            {t("layout.header.search.label")}
          </label>
          {/* Owner, m2 review item 2: on /market this box is the market's search. */}
          <Suspense
            fallback={
              <SearchInput
                id={searchId}
                className={styles.searchInput}
                placeholder={t("layout.header.search.placeholder")}
              />
            }
          >
            <HeaderSearchField
              id={searchId}
              className={styles.searchInput}
              placeholder={t("layout.header.search.placeholder")}
            />
          </Suspense>
          <button type="submit" className={styles.searchButton}>
            <Search size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
            <span className="visually-hidden">{t("layout.header.search.submit")}</span>
          </button>
        </form>

        <Disclosure
          kind="menu"
          buttonContent={
            <>
              <Menu size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
              <span className="visually-hidden">{t("layout.header.menu")}</span>
            </>
          }
        >
          <nav aria-label={navLabel} className={styles.nav}>
            <ul className={styles.links}>
              <li>
                <Link href={routes.home}>{t("layout.header.nav.home")}</Link>
              </li>
              <li>
                <Link href={routes.market}>{t("layout.header.nav.market")}</Link>
              </li>
              <li>
                <Link href={routes.wanted}>{t("layout.header.nav.wanted")}</Link>
              </li>
            </ul>
          </nav>
          {member === null ? (
            <VisitorActions />
          ) : (
            <MemberActions member={member} preview={preview} />
          )}
        </Disclosure>
      </div>
    </header>
  );
}

const icon = { size: 20, strokeWidth: 1.75, "aria-hidden": true, focusable: "false" } as const;

/** DEC103: the member's icon links, visible at every width. */
function QuickLinks({ member }: { member: HeaderMember }) {
  return (
    <ul className={styles.quick}>
      <li>
        <Link href={routes.messages} className={iconButtonClassName("ghost")}>
          <MessageCircle {...icon} />
          <span className="visually-hidden">{t("layout.header.member.messages")}</span>
        </Link>
      </li>
      <li>
        <Link href={routes.notifications} className={iconButtonClassName("ghost")}>
          <Bell {...icon} />
          <span className="visually-hidden">{t("layout.header.member.notifications")}</span>
          {/* Task 5.4: notifications.changed updates the number without a reload. */}
          <NotificationCount initial={member.unreadNotifications} />
        </Link>
      </li>
      <li>
        <Link href={routes.account.favorites} className={iconButtonClassName("ghost")}>
          <Heart {...icon} />
          <span className="visually-hidden">{t("layout.header.member.favorites")}</span>
        </Link>
      </li>
    </ul>
  );
}

function VisitorActions() {
  return (
    <div className={styles.actions}>
      <LinkButton href={routes.login} variant="ghost">
        {t("layout.header.visitor.login")}
      </LinkButton>
      <LinkButton href={routes.signup} variant="secondary">
        {t("layout.header.visitor.signup")}
      </LinkButton>
      <LinkButton href={routes.sell} variant="primary">
        <Plus {...icon} />
        {t("layout.header.visitor.addListing")}
      </LinkButton>
    </div>
  );
}

function MemberActions({ member, preview }: { member: HeaderMember; preview: boolean }) {
  return (
    <div className={styles.actions}>
      {/* Task 4.2: the wizard, for members too. */}
      <LinkButton href={routes.sell} variant="primary">
        <Plus {...icon} />
        {t("layout.header.member.addListing")}
      </LinkButton>
      <Disclosure
        kind="account"
        buttonContent={
          <>
            <User {...icon} />
            {t("layout.header.member.accountMenu")}
            <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
          </>
        }
      >
        <p className={styles.memberName}>
          <bdi>{member.name}</bdi>
        </p>
        {member.college !== undefined && (
          <p className={styles.memberCollege}>
            <bdi>{member.college}</bdi>
          </p>
        )}
        <ul className={styles.menuList}>
          <li>
            <Link href={routes.account.home}>{t("layout.header.member.account")}</Link>
          </li>
          <li>
            <Link href={routes.account.listings}>{t("layout.header.member.myListings")}</Link>
          </li>
          <li>
            <Link href={routes.account.wanted}>{t("layout.header.member.myWanted")}</Link>
          </li>
          <li>
            <Link href={routes.profile(member.id)}>{t("layout.header.member.publicProfile")}</Link>
          </li>
          <li>
            <Link href={routes.account.profile}>{t("layout.header.member.profile")}</Link>
          </li>
          <li>
            <Link href={routes.account.favorites}>{t("layout.header.member.favorites")}</Link>
          </li>
          <li>
            <Link href={routes.messages}>{t("layout.header.member.messages")}</Link>
          </li>
          {member.staff === true && (
            <li>
              <Link href={routes.admin.home}>{t("layout.header.member.admin")}</Link>
            </li>
          )}
        </ul>
        {/* API003: a POST with the CSRF token, never a GET link or a plain form (SEC05, task 3.3). */}
        <SignOutButton preview={preview ? "idle" : undefined} />
      </Disclosure>
    </div>
  );
}
