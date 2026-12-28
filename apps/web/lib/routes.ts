// Page routes from plan/screens.md and API paths from contracts/openapi.yaml, in one place.
// Pages that are not built yet return 404 until their task.
export const routes = {
  home: "/",
  market: "/market",
  wanted: "/wanted",
  // Task 4.6: a wanted request's public page (API043), the new request form (API045) and the
  // requester's edit page (API046).
  wantedItem: (id: string) => `/wanted/${encodeURIComponent(id)}`,
  wantedNew: "/wanted/new",
  wantedEdit: (id: string) => `/wanted/${encodeURIComponent(id)}/edit`,
  // Task 7.8 (DEC118): the policy pages and the two sections the footer links to.
  safety: "/guidelines#safety",
  privacy: "/privacy",
  contact: "/privacy#contact",
  terms: "/terms",
  guidelines: "/guidelines",
  login: "/login",
  signup: "/signup",
  // Task 3.4: the recovery request page (API006). Linked from the login page and the DEC64
  // message on the signup page.
  recover: "/recover",
  // Task 3.2: the email confirmation link page (API004), while confirmation is on.
  confirmEmail: "/auth/confirm",
  // Task 3.4: the recovery link page (API007), in both confirmation modes.
  recoverLink: "/auth/recover",
  // Task 3.6: an email change link (API021), and where it leads (?state=waiting or changed).
  emailChangeLink: "/auth/email-change",
  emailChangeDone: "/auth/email-change/done",
  // Task 3.7: the deletion recovery link (API028), and where it leads.
  accountRecoveryLink: "/auth/account-recovery",
  accountRecoveryDone: "/auth/account-recovery/done",
  // FR78, task 3.1: the state of a restricted or deletion-pending account.
  restricted: "/restricted",
  sell: "/sell",
  // DEC100: «انشر مثله», the wizard prefilled from the member's sold or archived listing.
  sellLike: (id: string) => `/sell?from=${encodeURIComponent(id)}`,
  // Task 4.3: a listing's public page (API032), shared as a deep link (TC81).
  listing: (id: string) => `/listing/${encodeURIComponent(id)}`,
  // Task 4.7: a member's public profile (API017 to API019) and its tabs (owner item e).
  profile: (id: string) => `/profile/${encodeURIComponent(id)}`,
  // Task 5.1: the inbox (API052) and one conversation (API053).
  messages: "/messages",
  // DEC104 (task m2): the inbox with one member only (API052 other_id).
  messagesWith: (memberId: string) => `/messages?other_id=${encodeURIComponent(memberId)}`,
  conversation: (id: string) => `/messages/${encodeURIComponent(id)}`,
  notifications: "/notifications",
  // Task 4.1: the upload test page (dev only, 404 with APP_ENV=production, like /dev/ui).
  devUpload: "/dev/upload",
  account: {
    // Task 3.5: the account page (API015) and the profile edit (API016).
    home: "/account",
    profile: "/account/profile",
    listings: "/account/listings",
    // Task 4.4: the edit page of one of the member's listings (API035).
    listingEdit: (id: string) => `/account/listings/${encodeURIComponent(id)}/edit`,
    wanted: "/account/wanted",
    favorites: "/account/favorites",
    // Task 5.5: «عروضي» (API113).
    offers: "/account/offers",
    // Task 6.1 (DEC106 h): the member's deals.
    deals: "/account/deals",
    // Task 6.2 (DEC106 h, DEC108): one deal with its reviews.
    deal: (id: string) => `/account/deals/${encodeURIComponent(id)}`,
    // Task 3.4: the new password, for the recovery session only (API008, DEC38).
    reset: "/account/reset",
    // Task 3.6: reauthentication, email and password change (API009, API020, API022).
    security: "/account/security",
    // Task 3.7: the deletion request (API026, DEC81).
    delete: "/account/delete",
    // Task 3.8: the optional email groups (API029). Item ح (task m1): a section of /account;
    // next.config.ts redirects the old /account/notifications here.
    emailPreferences: "/account#email",
    // Task 5.7: the private block list (API064, API063).
    blocks: "/account/blocks",
    // Task 7.2 (DEC110): the member's reports.
    reports: "/account/reports",
    // Task wa (DEC105, owner review item 4): the WhatsApp number and the buyer's button.
    whatsapp: "/account/whatsapp",
  },
  // Task 7.1 (FR54, DEC109 h): the admin panel; staff only, the generic 404 for anyone else.
  admin: {
    home: "/admin",
    // API100 to API102: the owner role only.
    roles: "/admin/roles",
    // Task m3 (DEC117 i and l): «أضف مشرفاً» (the owner role only) and «صلاحياتك».
    rolesAdd: "/admin/roles/add",
    permissions: "/admin/permissions",
    // Task 7.3 (DEC112): the report queue and one case.
    reports: "/admin/reports",
    report: (id: string) => `/admin/reports/${encodeURIComponent(id)}`,
    // Task 7.4 (DEC114): the members and one member's page.
    accounts: "/admin/accounts",
    account: (id: string) => `/admin/accounts/${encodeURIComponent(id)}`,
    // Task 7.5 (DEC115): listings, requests and reviews, and one content's page.
    content: "/admin/content",
    contentItem: (type: string, id: string) =>
      `/admin/content/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
  },
  api: {
    // API002 and API003 (task 3.3). POST only: no state change on GET (SEC05).
    login: "/api/auth/login",
    logout: "/api/auth/logout",
    // API006, API007 and API008 (task 3.4).
    recovery: "/api/auth/recovery",
    recoveryVerify: "/api/auth/recovery/verify",
    reset: "/api/auth/reset",
    // API009, API020, API021 and API022 (task 3.6).
    reauth: "/api/auth/reauth",
    emailChange: "/api/profile/email-change",
    emailChangeConfirm: "/api/profile/email-change/confirm",
    passwordChange: "/api/profile/password-change",
    // API026, API027 and API028 (task 3.7).
    deletion: "/api/profile/deletion",
    deletionRecoveryRequest: "/api/profile/deletion-recovery/request",
    deletionRecoveryConfirm: "/api/profile/deletion-recovery/confirm",
    // API015, API016 (task 3.5) and API119 (DEC69, its first form in task 3.5).
    me: "/api/me",
    profile: "/api/profile/me",
    policyAcknowledgments: "/api/me/policy-acknowledgments",
    currentPolicies: "/api/policies/current",
    // API078, API079, API115 and API029 (task 3.8).
    notifications: "/api/notifications",
    unreadCount: "/api/notifications/unread-count",
    // API120 (task 5.4, DEC92).
    realtimeToken: "/api/realtime/token",
    preferences: "/api/me/preferences",
    // DEC105: the member's WhatsApp number (API121, API122) and the buyer's link (API123).
    whatsapp: "/api/me/whatsapp",
    // API037 to API040 (task 4.1).
    uploadsAuthorize: "/api/uploads/authorize",
    upload: (id: string) => `/api/uploads/${encodeURIComponent(id)}`,
    mediaAccess: (id: string) => `/api/media/${encodeURIComponent(id)}/access`,
    uploadComplete: (id: string) => `/api/uploads/${encodeURIComponent(id)}/complete`,
    // API030 and API034 (task 4.2), API031 and API032 (task 4.3).
    catalog: "/api/catalog",
    listings: "/api/listings",
    listing: (id: string) => `/api/listings/${encodeURIComponent(id)}`,
    // API033 and API036 (task 4.4).
    myListings: "/api/me/listings",
    listingTransition: (id: string) => `/api/listings/${encodeURIComponent(id)}/transition`,
    // API048, API049 and API050 (task 4.5).
    myFavorites: "/api/me/favorites",
    favorite: (listingId: string) => `/api/favorites/${encodeURIComponent(listingId)}`,
    // API062, API063 and API064 (task 5.7).
    block: (userId: string) => `/api/blocks/${encodeURIComponent(userId)}`,
    myBlocks: "/api/me/blocks",
    // Task 7.2: API073 and API074.
    reports: "/api/reports",
    myReports: "/api/me/reports",
    // API042 to API047 (task 4.6).
    wanted: "/api/wanted",
    wantedItem: (id: string) => `/api/wanted/${encodeURIComponent(id)}`,
    wantedTransition: (id: string) => `/api/wanted/${encodeURIComponent(id)}/transition`,
    myWanted: "/api/me/wanted",
    // API017, API018 and API019 (task 4.7).
    publicProfile: (id: string) => `/api/profile/${encodeURIComponent(id)}`,
    profileListings: (id: string) => `/api/profile/${encodeURIComponent(id)}/listings`,
    profileReviews: (id: string) => `/api/profile/${encodeURIComponent(id)}/reviews`,
    // API051, API052 and API053 (task 5.1).
    conversations: "/api/conversations",
    conversation: (id: string) => `/api/conversations/${encodeURIComponent(id)}`,
    // Task 5.2: API054 and API055, and API056.
    conversationMessages: (id: string) => `/api/conversations/${encodeURIComponent(id)}/messages`,
    conversationRead: (id: string) => `/api/conversations/${encodeURIComponent(id)}/read`,
    conversationWhatsApp: (id: string) => `/api/conversations/${encodeURIComponent(id)}/whatsapp`,
    // Task 5.5: API057, API058 and API113.
    conversationOffers: (id: string) => `/api/conversations/${encodeURIComponent(id)}/offers`,
    offer: (id: string) => `/api/offers/${encodeURIComponent(id)}`,
    myOffers: "/api/me/offers",
    deals: "/api/deals",
    dealConfirm: (id: string) => `/api/deals/${encodeURIComponent(id)}/confirm`,
    dealCancel: (id: string) => `/api/deals/${encodeURIComponent(id)}/cancel`,
    myDeals: "/api/me/deals",
    // Task 6.2: API071.
    dealReviews: (id: string) => `/api/deals/${encodeURIComponent(id)}/reviews`,
    // Task 7.1: API100, and API101 and API102.
    adminRoles: "/api/admin/roles",
    adminRole: (userId: string, role: string) =>
      `/api/admin/roles/${encodeURIComponent(userId)}/${encodeURIComponent(role)}`,
    // Task 7.3: API083 to API086.
    adminReports: "/api/admin/reports",
    adminReport: (id: string) => `/api/admin/reports/${encodeURIComponent(id)}`,
    adminReportAssign: (id: string) => `/api/admin/reports/${encodeURIComponent(id)}/assign`,
    adminReportDecision: (id: string) => `/api/admin/reports/${encodeURIComponent(id)}/decision`,
    // Task 7.4: API087 and API088.
    adminAccounts: "/api/admin/accounts",
    adminAccountAction: (id: string) => `/api/admin/accounts/${encodeURIComponent(id)}/action`,
    // Task 7.5: API089; API090, API116 and API117; API118.
    adminListings: "/api/admin/listings",
    adminContentModeration: (type: "listing" | "wanted" | "review", id: string) =>
      `/api/admin/${type === "listing" ? "listings" : type === "review" ? "reviews" : "wanted"}/${encodeURIComponent(id)}/moderation`,
    adminProfileModeration: (id: string) =>
      `/api/admin/profiles/${encodeURIComponent(id)}/moderation`,
  },
} as const;
