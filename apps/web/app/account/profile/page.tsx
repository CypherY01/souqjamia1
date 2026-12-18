// /account/profile «تعديل الملف» (tasks 3.5 and 4.7, plan/screens.md): API016 for the avatar
// (its own section, owner item h, TC75, DEC88), the name and the college, and a link to the
// member's public profile. Read on the server through app.me() and
// app.active_colleges() (DEC77). The member's current college stays in the list even after it
// is deactivated, marked as no longer available (item 5). An unconfirmed member, or one who has
// not acknowledged new policy versions, sees why the form cannot save (API016 refuses both).
import type { Metadata } from "next";
import { headers } from "next/headers";
import { WHATSAPP_DEFAULT_COUNTRY, whatsAppCountries } from "@souq/domain";
import { t } from "@souq/i18n";
import { loadAccount } from "../../../lib/account/me";
import { memberDenial } from "../../../lib/auth/guards";
import { requireMemberPage } from "../../../lib/auth/page";
import { activeColleges } from "../../../lib/auth/policies";
import { appDb } from "../../../lib/db/app-client";
import { serverEnv } from "../../../lib/env";
import { traceIdOf } from "../../../lib/http/trace";
import { routes } from "../../../lib/routes";
import { whatsAppSettingsIn } from "../../../lib/whatsapp/whatsapp";
import { AvatarForm } from "./AvatarForm";
import { ProfileFeedbackProvider } from "./ProfileFeedback";
import { ProfileForm, type Blocked } from "./ProfileForm";
import { WhatsAppForm } from "./WhatsAppForm";
import styles from "./profile.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t("account.profile.pageTitle") };

export default async function ProfilePage() {
  const auth = await requireMemberPage(routes.account.profile);
  const traceId = traceIdOf(await headers());
  const db = appDb();
  const [{ me, state, avatarPending }, colleges, whatsapp] = await Promise.all([
    loadAccount(db, auth.identity, traceId, serverEnv().NEXT_PUBLIC_SUPABASE_URL),
    activeColleges(db, traceId),
    db.withActor(auth.identity.claims, traceId, (tx) => whatsAppSettingsIn(tx)),
  ]);
  const regionNames = new Intl.DisplayNames("ar", { type: "region" });

  const options = colleges.map((college) => ({ value: college.id, label: college.label_ar }));
  const current = me.college;
  if (current !== null && !options.some((option) => option.value === current.id)) {
    options.unshift({
      value: current.id,
      label: t("account.profile.college.inactive", { name: current.label_ar }),
    });
  }
  const denial = memberDenial(state);
  const blocked: Blocked | null =
    denial === "EMAIL_NOT_CONFIRMED" || denial === "TERMS_NOT_ACKNOWLEDGED" ? denial : null;

  return (
    <div className={styles.page}>
      <h1>{t("account.profile.pageTitle")}</h1>
      <p className={styles.public}>
        <a href={routes.profile(me.id)}>{t("profile.member.openProfile")}</a>
      </p>
      {/* Owner review 2 of m2 (item 4a): one message on the page at a time. */}
      <ProfileFeedbackProvider avatarPending={avatarPending}>
        <AvatarForm
          name={me.display_name}
          avatar={me.avatar}
          pending={avatarPending}
          version={me.version}
          blocked={blocked}
        />
        <ProfileForm
          initial={{
            displayName: me.display_name,
            collegeId: current?.id ?? "",
            version: me.version,
          }}
          colleges={options}
          blocked={blocked}
        />
        {/* DEC105: the optional WhatsApp number, with its preview. */}
        <WhatsAppForm
          initial={whatsapp}
          countries={whatsAppCountries((code) => regionNames.of(code))}
          defaultCountry={WHATSAPP_DEFAULT_COUNTRY}
        />
      </ProfileFeedbackProvider>
      <p className={styles.back}>
        <a href={routes.account.home}>{t("account.profile.back")}</a>
      </p>
    </div>
  );
}
