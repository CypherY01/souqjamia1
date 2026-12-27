// /admin/roles/add «أضف مشرفاً» (task m3, DEC117 i): what the three steps show on the server: the
// members found, each with «اختر» or why they cannot be added (moderatorBlock, the rules of
// API101), and the chosen member above steps 2 and 3. No "use client".
import { moderatorBlock } from "@souq/domain";
import { formatDate, t } from "@souq/i18n";
import type { AdminAccountRow } from "../../lib/admin/accounts";
import { publicImageSet } from "../../lib/media/public";
import { SafeText } from "../text/SafeText";
import { Avatar } from "../ui/Avatar";
import { LinkButton } from "../ui/Button";
import { AccountStateBadge } from "./AccountStateBadge";
import styles from "./admin.module.css";

export function blockOf(member: AdminAccountRow) {
  return moderatorBlock({
    roles: member.roles,
    accountStatus: member.account_status,
    deletionRequested: member.deletion_requested_at !== null,
  });
}

function MemberFace({ member, supabaseUrl }: { member: AdminAccountRow; supabaseUrl: string }) {
  return (
    <Avatar
      name={member.display_name}
      image={
        member.avatar_media_id === null ? null : publicImageSet(supabaseUrl, member.avatar_media_id)
      }
      size="sm"
      decorative
    />
  );
}

function Name({ text }: { text: string }) {
  return (
    <b>
      <SafeText text={text} newTabLabel={t("ui.newTab")} links={false} />
    </b>
  );
}

export function CandidateList({
  items,
  supabaseUrl,
  hrefOf,
}: {
  items: AdminAccountRow[];
  supabaseUrl: string;
  hrefOf: (id: string) => string;
}) {
  return (
    <section className={styles.panelCard} aria-label={t("admin.grant.results")}>
      <ul className={styles.rows}>
        {items.map((member) => {
          const block = blockOf(member);
          return (
            <li key={member.id} className={styles.person} data-candidate={block ?? "free"}>
              <MemberFace member={member} supabaseUrl={supabaseUrl} />
              <div className={styles.personText}>
                <p>
                  <Name text={member.display_name} />{" "}
                  <AccountStateBadge status={member.account_status} />
                </p>
                <p className={styles.quiet}>
                  {block === null
                    ? t("admin.grant.joined", { date: formatDate(member.joined_at) })
                    : t(`admin.grant.blocked.${block}`)}
                </p>
              </div>
              {block === null && (
                <LinkButton
                  href={hrefOf(member.id)}
                  variant="secondary"
                  size="sm"
                  aria-label={t("admin.grant.chooseMember", { name: member.display_name })}
                >
                  {t("admin.grant.choose")}
                </LinkButton>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ChosenMember({
  member,
  supabaseUrl,
}: {
  member: AdminAccountRow;
  supabaseUrl: string;
}) {
  const block = blockOf(member);
  return (
    <div className={styles.person} data-chosen-member={member.id}>
      <MemberFace member={member} supabaseUrl={supabaseUrl} />
      <div className={styles.personText}>
        <p>
          <Name text={member.display_name} />
        </p>
        <p className={styles.quiet}>
          {block === null
            ? t("admin.grant.joined", { date: formatDate(member.joined_at) })
            : t(`admin.grant.blocked.${block}`)}
        </p>
      </div>
    </div>
  );
}
