// Task m3 (DEC117 l): what each role may do in the admin panel, in the order of «صلاحياتك». The
// permissions are fixed (no per-moderator settings). It shows, it decides nothing: the database
// does. tests/integration/admin-home.test.ts asks the server for each line and role.

export interface StaffPermission {
  key:
    | "review_reports"
    | "restrict_members"
    | "reset_profile"
    | "moderate_content"
    | "ban"
    | "member_email"
    | "assign_cases"
    | "staff_reports"
    | "manage_roles"
    | "browse_conversations";
  owner: boolean;
  moderator: boolean;
}

export const STAFF_PERMISSIONS: readonly StaffPermission[] = [
  { key: "review_reports", owner: true, moderator: true },
  { key: "restrict_members", owner: true, moderator: true },
  { key: "reset_profile", owner: true, moderator: true },
  { key: "moderate_content", owner: true, moderator: true },
  { key: "ban", owner: true, moderator: false },
  { key: "member_email", owner: true, moderator: false },
  { key: "assign_cases", owner: true, moderator: false },
  { key: "staff_reports", owner: true, moderator: false },
  { key: "manage_roles", owner: true, moderator: false },
  { key: "browse_conversations", owner: false, moderator: false },
];

/** Why a member cannot be made a moderator (API101 refuses the same ones). */
export type ModeratorBlock = "owner" | "moderator" | "banned" | "suspended" | "deletion";

/** DEC117 i: null when the member may be chosen in «أضف مشرفاً». */
export function moderatorBlock(member: {
  roles: readonly string[];
  accountStatus: string;
  deletionRequested: boolean;
}): ModeratorBlock | null {
  if (member.roles.includes("owner")) return "owner";
  if (member.roles.includes("moderator")) return "moderator";
  if (member.accountStatus === "banned") return "banned";
  if (member.accountStatus === "suspended") return "suspended";
  return member.deletionRequested ? "deletion" : null;
}
