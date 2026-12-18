import type { Metadata } from "next";
import { Noto_Sans_Arabic } from "next/font/google";
import { headers } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { t } from "@souq/i18n";
import { log } from "@souq/log";
import { MAIN_CONTENT_ID, SkipLink } from "../components/layout/SkipLink";
import { SiteFooter } from "../components/layout/SiteFooter";
import { SiteHeader, type HeaderMember } from "../components/layout/SiteHeader";
import { RealtimeProvider } from "../components/realtime/RealtimeProvider";
import { memberDenial, staffDenial } from "../lib/auth/guards";
import { pageSession } from "../lib/auth/page";
import { appDb } from "../lib/db/app-client";
import { serverEnv, turnstileStubOn } from "../lib/env";
import { traceIdOf } from "../lib/http/trace";
import { readUnreadCount } from "../lib/notifications/list";
import "./tokens.css";
import "./globals.css";
import styles from "./layout.module.css";

// Chapter 02: Noto Sans Arabic, whose files also carry Noto's Latin letters and the Western digits.
// next/font downloads the files at build time and serves them from this site, so visitors'
// browsers never contact Google. Task m2 (DEC103, the fallback font seen at times): the Latin file
// was not preloaded, so prices, digits and Latin text showed in the fallback font until it came;
// both files are preloaded now, and the separate Noto Sans (never reached, as Noto Sans Arabic
// covers Latin first) is gone. tests/e2e/shell.spec.ts checks both are in use after loading.
const arabic = Noto_Sans_Arabic({
  subsets: ["arabic", "latin"],
  variable: "--font-arabic",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: t("common.app.name"), template: `%s · ${t("common.app.name")}` },
  description: t("common.app.description"),
};

/**
 * Task 3.1 (from task 1.5): the member variant of the header for an ordinary session. A limited
 * session or a guest sees the visitor header. If the database does not answer, the header falls
 * back to the visitor variant, and the page shows its own error state where it needs the data.
 * Task 3.8 (API115, item 10): the unread count for a session with member access only. If the
 * count fails, the header shows no number and the page still renders.
 */
async function headerMember(): Promise<HeaderMember | null> {
  try {
    const auth = await pageSession();
    if (auth === null || auth.identity.limited) return null;
    const active = memberDenial(auth.state) === null;
    return {
      id: auth.state.userId,
      name: auth.state.displayName,
      unreadNotifications: active ? await unreadOf(auth) : 0,
      active,
      // Task 7.1 (DEC109 h): «لوحة الإدارة» for a member with a role.
      staff: staffDenial(auth.state, false) === null,
    };
  } catch (error) {
    log.warn("layout.session_unavailable", { name: (error as Error).name });
    return null;
  }
}

async function unreadOf(auth: NonNullable<Awaited<ReturnType<typeof pageSession>>>) {
  try {
    return await readUnreadCount(appDb(), auth.identity, traceIdOf(await headers()));
  } catch (error) {
    log.warn("layout.unread_unavailable", { name: (error as Error).name });
    return 0;
  }
}

// DEC30: Arabic only, right to left.
// SEC06: the CSP nonce is new on every request, so every page renders on request (task 1.6).
export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  await connection();
  const env = serverEnv();
  const member = await headerMember();
  return (
    <html
      lang="ar"
      dir="rtl"
      className={arabic.variable}
      // Task 3.5: E2E's Turnstile stand-in (components/auth/Turnstile.tsx), never in production.
      data-turnstile-stub={turnstileStubOn(env) ? "" : undefined}
    >
      <body>
        <SkipLink />
        {/* Task 4.0 (owner condition 2): why buttons stay disabled when scripts never run. */}
        <noscript>
          <p className={styles.noscript}>{t("layout.noscript")}</p>
        </noscript>
        {/* Task 5.4 (DEC92): Realtime for a member with member access only. */}
        <RealtimeProvider
          memberId={member?.active === true ? member.id : null}
          supabaseUrl={env.NEXT_PUBLIC_SUPABASE_URL}
          publishableKey={env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
        >
          <SiteHeader member={member} />
          <main id={MAIN_CONTENT_ID} tabIndex={-1} className={styles.main}>
            {children}
          </main>
        </RealtimeProvider>
        <SiteFooter />
      </body>
    </html>
  );
}
