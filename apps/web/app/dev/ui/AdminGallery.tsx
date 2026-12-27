// Task 7.1 (DEC29, DEC109): the admin panel's components. The menu for the owner (with «الأدوار»)
// and for a moderator, and the roles page (preview, no request): an active owner from the
// bootstrap, an active moderator with «اسحب الدور», a revoked grant, and the empty history.
// The password gate (AdminGate) is the account's ReauthForm, shown on /account/security.
// Task 7.3 (DEC112, DEC113): the menu with the open reports, the queue's cases, a case's content
// (a reported message with its thread and an image button, a running suspension), a closed case,
// and the decision form for an active, a suspended (the 7-day option disabled with its reason) and
// a banned account (every restriction disabled), for the owner and for a moderator.
import { t } from "@souq/i18n";
import {
  AccountActionForm,
  AccountActions,
} from "../../../components/admin/accounts/AccountActions";
import { AccountList } from "../../../components/admin/accounts/AccountList";
import {
  AccountFacts,
  AccountHead,
  AccountHistory,
  AccountReports,
} from "../../../components/admin/accounts/AccountView";
import { CandidateList, ChosenMember } from "../../../components/admin/AddModerator";
import { AdminHeader } from "../../../components/admin/AdminHeader";
import { AdminNav } from "../../../components/admin/AdminNav";
import { FilterChips } from "../../../components/admin/FilterChips";
import { GrantForm } from "../../../components/admin/GrantForm";
import { HomeOldest, HomeShortcuts, HomeStats } from "../../../components/admin/HomeView";
import { ModeratorPermissions, PermissionTable } from "../../../components/admin/Permissions";
import { RoleAdmin } from "../../../components/admin/RoleAdmin";
import { CaseAssign, DecisionForm } from "../../../components/admin/reports/CaseActions";
import {
  AccountLine,
  CaseDecided,
  CaseEvidence,
  CaseReport,
} from "../../../components/admin/reports/CaseView";
import { QueueList } from "../../../components/admin/reports/QueueList";
import type { AccountHistoryItem, AdminAccountDetail } from "../../../lib/admin/accounts";
import type { AdminReportDetail, AdminReportSummary } from "../../../lib/admin/reports";
import type { RoleGrant } from "../../../lib/admin/roles";
import {
  ContentActionForm,
  ContentActions,
} from "../../../components/admin/content/ContentActions";
import { ContentList } from "../../../components/admin/content/ContentList";
import {
  ContentHead,
  ContentHistory,
  ContentMain,
  ContentReports,
} from "../../../components/admin/content/ContentView";
import type { ContentAction } from "@souq/domain";
import type { AdminContentDetail, AdminContentRow } from "../../../lib/admin/content";
import { SearchField } from "../../../components/admin/SearchField";
import { Welcome } from "../../../components/admin/Welcome";
import { routes } from "../../../lib/routes";
import styles from "./page.module.css";

const OWNER_ID = "00000000-0000-4000-8000-0000000000c1";
const owner: RoleGrant = {
  id: "00000000-0000-4000-8000-0000000000d1",
  user_id: OWNER_ID,
  display_name: "مالك تجريبي",
  role: "owner",
  granted_by: null,
  granted_by_name: null,
  granted_at: "2026-12-01T09:00:00Z",
  revoked_at: null,
  revoked_by: null,
  revoked_by_name: null,
  reason: "owner_bootstrap",
  revoke_reason: null,
};
const moderator: RoleGrant = {
  ...owner,
  id: "00000000-0000-4000-8000-0000000000d2",
  user_id: "00000000-0000-4000-8000-0000000000c2",
  display_name: "مشرف تجريبي",
  role: "moderator",
  granted_by: OWNER_ID,
  granted_by_name: "مالك تجريبي",
  granted_at: "2026-12-10T12:30:00Z",
  reason: "مشرف للتجربة مع الطلاب",
};
const revoked: RoleGrant = {
  ...moderator,
  id: "00000000-0000-4000-8000-0000000000d3",
  user_id: "00000000-0000-4000-8000-0000000000c3",
  display_name: "مشرف سابق تجريبي",
  revoked_at: "2026-12-15T18:00:00Z",
  revoked_by: OWNER_ID,
  revoked_by_name: "مالك تجريبي",
  revoke_reason: "انتهت فترة التجربة",
};

const NOW = new Date("2026-12-24T12:00:00Z");
const MEMBER_ID = "00000000-0000-4000-8000-0000000000e1";
const REPORTER_ID = "00000000-0000-4000-8000-0000000000e2";

const summary: AdminReportSummary = {
  id: "00000000-0000-4000-8000-0000000000f1",
  target_type: "message",
  target_id: "00000000-0000-4000-8000-0000000000f9",
  target_user_id: MEMBER_ID,
  target_label: "عضو تجريبي 1",
  reason: "harassment",
  status: "received",
  assigned_to: null,
  assigned_name: null,
  created_at: "2026-12-24T09:00:00Z",
  closed_at: null,
  version: 1,
  open_on_target: 2,
};
const listingSummary: AdminReportSummary = {
  ...summary,
  id: "00000000-0000-4000-8000-0000000000f2",
  target_type: "listing",
  target_label: "آلة حاسبة علمية مستعملة بحالة ممتازة مع غطاء أصلي",
  reason: "fraud",
  status: "in_review",
  assigned_to: OWNER_ID,
  assigned_name: "مالك تجريبي",
  created_at: "2026-12-21T09:00:00Z",
  open_on_target: 1,
};
const closedSummary: AdminReportSummary = {
  ...listingSummary,
  id: "00000000-0000-4000-8000-0000000000f3",
  status: "dismissed",
  closed_at: "2026-12-22T12:00:00Z",
  open_on_target: 0,
};

const detail: AdminReportDetail = {
  ...summary,
  reporter_id: REPORTER_ID,
  reporter_name: "مبلّغ تجريبي",
  details: "يرسل رسائل مزعجة بعد أن اعتذرت عن البيع.",
  target_user_name: "عضو تجريبي 1",
  target_user_staff: false,
  target_user_owner: false,
  target_now: null,
  decision: null,
  decision_reason: null,
  notice_reason: null,
  decided_by: null,
  decided_by_name: null,
  pending_deal: false,
  account: {
    state: "suspended",
    suspended_until: "2027-01-13T12:00:00Z",
    deletion_requested: false,
    has_avatar: true,
    name_system: false,
  },
  evidence: [
    {
      id: "00000000-0000-4000-8000-0000000000a1",
      captured_at: "2026-12-24T09:00:00Z",
      content: {
        type: "text",
        sender_id: REPORTER_ID,
        body: "شكراً، بعتها لشخص آخر.",
        created_at: "2026-12-24T08:40:00Z",
      },
      message_seq: 4,
      is_reported: false,
      media_ids: [],
    },
    {
      id: "00000000-0000-4000-8000-0000000000a2",
      captured_at: "2026-12-24T09:00:00Z",
      content: {
        type: "text",
        sender_id: MEMBER_ID,
        body: "رسالة مزعجة تجريبية.",
        created_at: "2026-12-24T08:55:00Z",
      },
      message_seq: 5,
      is_reported: true,
      media_ids: ["00000000-0000-4000-8000-0000000000b1"],
    },
  ],
  related: [],
};
const closed: AdminReportDetail = {
  ...detail,
  status: "actioned",
  closed_at: "2026-12-24T11:00:00Z",
  decision: "warn",
  decision_reason: "أول مخالفة، تحذير يكفي.",
  notice_reason: "harassment",
  decided_by: OWNER_ID,
  decided_by_name: "مالك تجريبي",
};
const active: AdminReportDetail = {
  ...detail,
  target_type: "listing",
  target_now: "visible",
  pending_deal: true,
  account: {
    state: "active",
    suspended_until: null,
    deletion_requested: false,
    has_avatar: false,
    name_system: true,
  },
};
const banned: AdminReportDetail = {
  ...detail,
  account: {
    state: "banned",
    suspended_until: null,
    deletion_requested: false,
    has_avatar: true,
    name_system: false,
  },
};

function decisionForm(value: AdminReportDetail, owner: boolean) {
  return (
    <DecisionForm
      detail={value}
      owner={owner}
      now={NOW.toISOString()}
      siteKey=""
      preview
      inDialog={false}
    />
  );
}

// Task 7.4 (DEC114): a suspended member with an open case and a history longer than five.
const suspendAction: AccountHistoryItem = {
  id: "00000000-0000-4000-8000-000000000101",
  action: "suspend",
  target_type: "user",
  target_id: MEMBER_ID,
  previous_name: null,
  suspend_days: 30,
  ends_at: "2027-01-13T12:00:00Z",
  reversed_at: null,
  notice_reason: "harassment",
  reason: "تكرر الإزعاج بعد التحذير.",
  actor_name: "مشرف تجريبي",
  own_report: false,
  report_id: summary.id,
  created_at: "2026-12-14T12:00:00Z",
};
const member: AdminAccountDetail = {
  id: MEMBER_ID,
  display_name: "عضو تجريبي 1",
  email: "member@souqjamia1.test",
  account_status: "suspended",
  suspended_until: "2027-01-13T12:00:00Z",
  deletion_requested_at: null,
  roles: [],
  joined_at: "2026-10-02T09:00:00Z",
  version: 4,
  profile_version: 2,
  name_system: false,
  has_avatar: true,
  avatar: null,
  public_page: false,
  active_listings: 3,
  active_wanted: 1,
  is_self: false,
  reporter_blocked: false,
  reports: [
    {
      id: summary.id,
      target_type: summary.target_type,
      target_label: summary.target_label,
      reason: summary.reason,
      status: summary.status,
      created_at: summary.created_at,
    },
  ],
  reports_total: 1,
  history: [
    suspendAction,
    {
      ...suspendAction,
      id: "00000000-0000-4000-8000-000000000102",
      action: "hide_content",
      target_type: "listing",
      suspend_days: null,
      ends_at: null,
      notice_reason: "fraud",
      reason: null,
      actor_name: null,
      own_report: true,
      report_id: null,
      created_at: "2026-12-10T12:00:00Z",
    },
  ],
  history_total: 7,
};
const activeMember: AdminAccountDetail = {
  ...member,
  account_status: "active",
  suspended_until: null,
  public_page: true,
  reports: [],
  reports_total: 0,
  history: [],
  history_total: 0,
};
const bannedMember: AdminAccountDetail = {
  ...member,
  account_status: "banned",
  suspended_until: null,
};

// Task 7.5 (DEC115): a listing with a pending deal, a hidden review, and an open case.
const contentDetail: AdminContentDetail = {
  type: "listing",
  id: "00000000-0000-4000-8000-0000000000c1",
  owner_id: MEMBER_ID,
  owner_name: "عضو تجريبي 1",
  owner_deleted: false,
  title: "آلة حاسبة علمية مستعملة",
  body: "تعمل جيداً مع الغطاء الأصلي.",
  price_minor: 12_000,
  is_negotiable: true,
  condition: "good",
  urgent: null,
  category_label_ar: "إلكترونيات",
  rating: null,
  subject_id: null,
  subject_name: null,
  status: "active",
  created_at: "2026-12-20T09:00:00Z",
  hidden_at: null,
  notice_reason: null,
  version: 3,
  public_page: true,
  images: [],
  is_self: false,
  reporter_blocked: false,
  pending_deal: true,
  reports: [],
  history: [
    {
      id: "00000000-0000-4000-8000-000000000201",
      action: "hide_content",
      reversed_at: "2026-12-22T12:00:00Z",
      notice_reason: "fraud",
      reason: "السعر لا يطابق الوصف.",
      actor_name: "مشرف تجريبي",
      own_report: false,
      report_id: null,
      created_at: "2026-12-21T12:00:00Z",
    },
  ],
};
const hiddenReview: AdminContentDetail = {
  ...contentDetail,
  type: "review",
  id: "00000000-0000-4000-8000-0000000000c2",
  title: null,
  body: "تعليق تجريبي.",
  price_minor: null,
  is_negotiable: null,
  condition: null,
  category_label_ar: null,
  rating: 1,
  subject_id: OWNER_ID,
  subject_name: "بائع تجريبي",
  status: null,
  hidden_at: "2026-12-23T12:00:00Z",
  notice_reason: "harassment",
  public_page: false,
  pending_deal: false,
};
const reportedContent: AdminContentDetail = {
  ...contentDetail,
  reports: [
    { id: summary.id, reason: "fraud", status: "received", created_at: summary.created_at },
  ],
};
const contentRow: AdminContentRow = {
  id: contentDetail.id,
  type: "listing",
  title: contentDetail.title,
  rating: null,
  price_minor: 12_000,
  status: "active",
  hidden_at: null,
  notice_reason: null,
  owner_id: MEMBER_ID,
  owner_name: "عضو تجريبي 1",
  created_at: contentDetail.created_at,
  version: 3,
};

function contentForm(value: AdminContentDetail, action: ContentAction) {
  return <ContentActionForm detail={value} action={action} siteKey="" preview inDialog={false} />;
}

function accountForm(value: AdminAccountDetail, owner: boolean) {
  return (
    <AccountActionForm
      detail={value}
      owner={owner}
      now={NOW.toISOString()}
      siteKey=""
      preview
      inDialog={false}
    />
  );
}

export function AdminGallery() {
  return (
    <div className={styles.stack}>
      <p>{t("dev.admin.nav")}</p>
      <AdminNav owner openReports={3} />
      <AdminNav owner={false} openReports={0} />
      <p>{t("dev.admin.header")}</p>
      <AdminHeader />
      <p>{t("dev.admin.home")}</p>
      <Welcome role="owner" />
      <Welcome role="moderator" />
      <HomeStats
        counts={{
          openReports: 6,
          suspended: 0,
          hidden: { listing: 2, wanted: 1, review: 1 },
          moderatorActive: true,
        }}
      />
      <HomeOldest items={[summary, listingSummary]} now={NOW} />
      <HomeOldest items={[]} now={NOW} />
      <HomeShortcuts owner assignment />
      <p>{t("dev.admin.permissions")}</p>
      <PermissionTable role="owner" />
      <PermissionTable role="moderator" />
      <p>{t("dev.admin.add")}</p>
      <CandidateList
        supabaseUrl=""
        items={[activeMember, member, bannedMember].map((item) => ({
          ...item,
          email: null,
          avatar_media_id: null,
        }))}
        hrefOf={() => routes.admin.rolesAdd}
      />
      <ChosenMember
        supabaseUrl=""
        member={{ ...activeMember, email: null, avatar_media_id: null }}
      />
      <ModeratorPermissions />
      <GrantForm
        member={{ id: MEMBER_ID, name: activeMember.display_name }}
        backHref={routes.admin.rolesAdd}
        siteKey=""
        preview
      />
      <p>{t("dev.admin.filters")}</p>
      <FilterChips
        label={t("admin.cases.filter.label")}
        items={[
          {
            key: "open",
            label: t("admin.cases.filter.openCount", { count: "6" }),
            href: routes.admin.reports,
            current: true,
          },
          {
            key: "dismissed",
            label: t("admin.cases.filter.dismissed"),
            href: routes.admin.reports,
            current: false,
          },
        ]}
      />
      <p>{t("dev.admin.queue")}</p>
      <QueueList items={[summary, listingSummary]} now={NOW} />
      <p>{t("dev.admin.queueAlone")}</p>
      <QueueList items={[summary]} now={NOW} assignment={false} />
      <p>{t("dev.admin.queueClosed")}</p>
      <QueueList items={[closedSummary]} now={NOW} closed />
      <p>{t("dev.admin.case")}</p>
      <CaseAssign detail={detail} viewerId={OWNER_ID} owner reviewers={[]} preview />
      <AccountLine detail={detail} />
      <CaseReport detail={detail} now={NOW} />
      <CaseEvidence detail={detail} />
      <p>{t("dev.admin.closed")}</p>
      <CaseDecided detail={closed} />
      <p>{t("dev.admin.decisionActive")}</p>
      {decisionForm(active, true)}
      <p>{t("dev.admin.decisionSuspended")}</p>
      {decisionForm(detail, true)}
      <p>{t("dev.admin.decisionBanned")}</p>
      {decisionForm(banned, true)}
      <p>{t("dev.admin.decisionModerator")}</p>
      {decisionForm(active, false)}
      <p>{t("dev.admin.accounts")}</p>
      <SearchField
        id="gallery-search"
        action={routes.admin.accounts}
        label={t("admin.accounts.search")}
        placeholder={t("admin.accounts.placeholderOwner")}
        submitLabel={t("admin.accounts.submit")}
        value=""
      />
      <AccountList
        supabaseUrl=""
        items={[member, activeMember, bannedMember].map((item, index) => ({
          ...item,
          id: `${MEMBER_ID.slice(0, -1)}${String(index + 2)}`,
          email: null,
          avatar_media_id: null,
        }))}
      />
      <p>{t("dev.admin.account")}</p>
      <AccountHead detail={member} />
      <AccountFacts detail={member} />
      <AccountReports detail={member} now={NOW} />
      <AccountHistory detail={member} />
      <p>{t("dev.admin.accountActive")}</p>
      {accountForm(activeMember, false)}
      <p>{t("dev.admin.accountSuspended")}</p>
      {accountForm(member, true)}
      <p>{t("dev.admin.accountBanned")}</p>
      {accountForm(bannedMember, true)}
      <p>{t("dev.admin.contents")}</p>
      <ContentList
        items={[
          contentRow,
          {
            ...contentRow,
            id: "00000000-0000-4000-8000-0000000000c3",
            hidden_at: "2026-12-23T12:00:00Z",
            notice_reason: "fraud",
          },
        ]}
      />
      <ContentList
        items={[
          {
            ...contentRow,
            type: "review",
            id: hiddenReview.id,
            title: hiddenReview.body,
            rating: 1,
            price_minor: null,
            status: null,
            hidden_at: hiddenReview.hidden_at,
            notice_reason: "harassment",
          },
        ]}
      />
      <p>{t("dev.admin.content")}</p>
      <ContentHead detail={hiddenReview} />
      <ContentMain detail={contentDetail} />
      <ContentReports detail={reportedContent} now={NOW} />
      <ContentHistory detail={contentDetail} />
      <p>{t("dev.admin.contentHide")}</p>
      {contentForm(contentDetail, "hide")}
      <p>{t("dev.admin.contentUnhide")}</p>
      {contentForm(hiddenReview, "unhide")}
      <p>{t("dev.admin.contentBlocked")}</p>
      <ContentActions detail={reportedContent} siteKey="" />
      <p>{t("dev.admin.accountReporter")}</p>
      <AccountActions
        detail={{ ...activeMember, reporter_blocked: true }}
        owner={false}
        now={NOW.toISOString()}
        siteKey=""
      />
      <p>{t("dev.admin.roles")}</p>
      <RoleAdmin grants={[owner, moderator, revoked]} siteKey="" preview />
      <p>{t("dev.admin.empty")}</p>
      <RoleAdmin grants={[owner]} siteKey="" preview />
    </div>
  );
}
