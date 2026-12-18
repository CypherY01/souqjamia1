// Task 7.1 (DEC29, DEC109): the admin panel's components. The menu for the owner (with «الأدوار»)
// and for a moderator, and the roles page (preview, no request): an active owner from the
// bootstrap, an active moderator with «اسحب الدور», a revoked grant, and the empty history.
// The password gate (AdminGate) is the account's ReauthForm, shown on /account/security.
import { t } from "@souq/i18n";
import { AdminNav } from "../../../components/admin/AdminNav";
import { RoleAdmin } from "../../../components/admin/RoleAdmin";
import type { RoleGrant } from "../../../lib/admin/roles";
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
  reason: "DEC109 d: one-time owner bootstrap",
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

export function AdminGallery() {
  return (
    <div className={styles.stack}>
      <p>{t("dev.admin.nav")}</p>
      <AdminNav owner />
      <AdminNav owner={false} />
      <p>{t("dev.admin.roles")}</p>
      <RoleAdmin grants={[owner, moderator, revoked]} siteKey="" preview />
      <p>{t("dev.admin.empty")}</p>
      <RoleAdmin grants={[owner]} siteKey="" preview />
    </div>
  );
}
