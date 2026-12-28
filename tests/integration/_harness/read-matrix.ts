// DEC77 (task 3.5): the read-permission matrix. A read function is a STABLE or IMMUTABLE function
// in app that a server role may execute: the server reads through these, never as
// authenticated. Each one is listed here with the integration tests that prove what a third
// party and a guest get from it. securityViolations() (security.ts) fails on a read function
// missing here, on an entry whose test is not found, and on an entry for a function that is gone.
//
// A test is found when an integration test file under tests/integration contains its title as
// a quoted string, so write each title literally in it("...") (no template or it.each title).
// The key is the signature as the check prints it: app.name(type, type).

export interface ReadFunctionTests {
  /** What the function returns, and to whom. */
  reads: string;
  /** Title of the test proving a third party never reads another member's data through it. */
  thirdParty: string;
  /** Title of the test proving what a guest (no identity) gets from it. */
  guest: string;
}

export const READ_MATRIX: Readonly<Record<string, ReadFunctionTests>> = {
  "app.me()": {
    reads: "API015: the private account fields of the session's own member (task 3.5)",
    thirdParty: "DEC77 app.me(): another member's session reads only its own account",
    guest: "DEC77 app.me(): a guest is UNAUTHENTICATED",
  },
  "app.session_context()": {
    reads: "the live session and account state of the session's own member (task 3.1)",
    thirdParty: "DEC77 app.session_context(): another member's session reads only its own state",
    guest: "DEC77 app.session_context(): a guest is UNAUTHENTICATED",
  },
  "app.current_policies()": {
    reads: "API114: the policy versions in force, public (task 3.2)",
    thirdParty: "DEC77 app.current_policies(): a member gets the same public rows as a guest",
    guest: "DEC77 app.current_policies(): a guest reads the versions in force",
  },
  "app.active_colleges()": {
    reads: "the active colleges for pick lists, public (task 3.2)",
    thirdParty: "DEC77 app.active_colleges(): a member gets the same public rows as a guest",
    guest: "DEC77 app.active_colleges(): a guest reads the active colleges only",
  },
  "app.job_queue_health()": {
    reads: "two queue counts for /readyz, no member data (task 2.5)",
    thirdParty: "DEC77 app.job_queue_health(): a member's identity changes nothing",
    guest: "DEC77 app.job_queue_health(): a guest reads two counts only",
  },
  "app.deletion_recovery_pending(text)": {
    reads: "API027: whether a recovery link may be sent to an address, server only (task 3.7)",
    thirdParty: "DEC77 app.deletion_recovery_pending(): a member's identity changes nothing",
    guest: "DEC77 app.deletion_recovery_pending(): a guest reads one boolean for the given address",
  },
  "app.my_notifications(timestamp with time zone, uuid, integer)": {
    reads: "API078: the session member's own notifications of the last 90 days (task 3.8)",
    thirdParty:
      "DEC77 app.my_notifications(): another member's session reads only its own notifications",
    guest: "DEC77 app.my_notifications(): a guest is UNAUTHENTICATED",
  },
  "app.unread_notification_count()": {
    reads: "API115: the session member's own unread count (task 3.8)",
    thirdParty:
      "DEC77 app.unread_notification_count(): another member's session counts only its own",
    guest: "DEC77 app.unread_notification_count(): a guest is UNAUTHENTICATED",
  },
  "app.notification_email(uuid)": {
    reads:
      "email.send: the address and event of one notification if it may be sent now, worker only (task 3.8)",
    thirdParty: "DEC77 app.notification_email(): a member's identity changes nothing",
    guest: "DEC77 app.notification_email(): a guest reads the email of the given notification only",
  },
  "app.upload_status(uuid)": {
    reads:
      "API039: the state of the session member's own upload and its private preview key (task 4.1)",
    thirdParty: "DEC77 app.upload_status(): another member's session reads only its own uploads",
    guest: "DEC77 app.upload_status(): a guest is UNAUTHENTICATED",
  },
  "app.active_categories()": {
    reads: "API030: the active categories for pick lists, public (task 4.2)",
    thirdParty: "DEC77 app.active_categories(): a member gets the same public rows as a guest",
    guest: "DEC77 app.active_categories(): a guest reads the active categories only",
  },
  "app.owner_listing(uuid)": {
    reads: "API034: the session member's own listing (OwnerListing, task 4.2)",
    thirdParty:
      "DEC77 app.owner_listing(): another member's session reads no row of a listing it does not own",
    guest: "DEC77 app.owner_listing(): a guest is UNAUTHENTICATED",
  },
  "app.owner_listing_images(uuid)": {
    reads: "API034: the images of the session member's own listing (task 4.2)",
    thirdParty:
      "DEC77 app.owner_listing_images(): another member's session reads no image of a listing it does not own",
    guest: "DEC77 app.owner_listing_images(): a guest is UNAUTHENTICATED",
  },
  "app.my_listings(listing_status, text, uuid, integer)": {
    reads: "API033: one status tab of the session member's own listings (task 4.4)",
    thirdParty: "DEC77 app.my_listings(): another member's session reads only its own listings",
    guest: "DEC77 app.my_listings(): a guest is UNAUTHENTICATED",
  },
  "app.market_listings(text, category_key, item_condition, text, smallint, text, uuid, integer)": {
    reads:
      "API031: public market cards (active, not hidden, visible seller), with the DEC84 match tier (task 4.3)",
    thirdParty: "DEC77 app.market_listings(): a member gets the same public cards as a guest",
    guest: "DEC77 app.market_listings(): a guest reads public cards only",
  },
  "app.public_listing(uuid)": {
    reads:
      "API032: a public listing, its seller's public fields and the reader's capabilities (task 4.3)",
    thirdParty:
      "DEC77 app.public_listing(): a member reads the same public listing as a guest, with its own capabilities",
    guest:
      "DEC77 app.public_listing(): a guest reads a public listing with sign_in_required and nothing of a hidden one",
  },
  "app.public_listing_images(uuid)": {
    reads:
      "API032: the images of a public listing and whether their public copies exist (task 4.3)",
    thirdParty: "DEC77 app.public_listing_images(): a member reads the same images as a guest",
    guest: "DEC77 app.public_listing_images(): a guest reads the images of a public listing only",
  },
  "app.my_favorites(text, uuid, integer)": {
    reads:
      "API048: the session member's own favorites; an unavailable listing is only its id (task 4.5)",
    thirdParty: "DEC77 app.my_favorites(): another member's session reads only its own favorites",
    guest: "DEC77 app.my_favorites(): a guest is UNAUTHENTICATED",
  },
  "app.favorite_flags(uuid[])": {
    reads: "is_favorite: which of the given listings the reader saved (task 4.5)",
    thirdParty: "DEC77 app.favorite_flags(): another member's session reads only its own saves",
    guest: "DEC77 app.favorite_flags(): a guest reads no row",
  },
  "app.wanted_list(text, category_key, boolean, smallint, text, uuid, integer)": {
    reads:
      "API042: public wanted cards (active now, not hidden, visible requester), with the DEC87 match tier (task 4.6)",
    thirdParty: "DEC77 app.wanted_list(): a member gets the same public cards as a guest",
    guest: "DEC77 app.wanted_list(): a guest reads public cards only",
  },
  "app.public_wanted(uuid)": {
    reads:
      "API043: a public wanted request, its requester's public fields and the reader's capabilities (task 4.6)",
    thirdParty:
      "DEC77 app.public_wanted(): a member reads the same public request as a guest, with its own capabilities",
    guest:
      "DEC77 app.public_wanted(): a guest reads a public request with sign_in_required and nothing of a hidden one",
  },
  "app.my_wanted(wanted_status, text, uuid, integer)": {
    reads: "API044: one status tab of the session member's own wanted requests (task 4.6)",
    thirdParty: "DEC77 app.my_wanted(): another member's session reads only its own requests",
    guest: "DEC77 app.my_wanted(): a guest is UNAUTHENTICATED",
  },
  "app.owner_wanted(uuid)": {
    reads: "API045 to API047: the session member's own wanted request (OwnerWanted, task 4.6)",
    thirdParty:
      "DEC77 app.owner_wanted(): another member's session reads no row of a request it does not own",
    guest: "DEC77 app.owner_wanted(): a guest is UNAUTHENTICATED",
  },
  "app.public_profile(uuid)": {
    reads:
      "API017: a visible profile's public fields, its avatar when public and its tab counts (task 4.7)",
    thirdParty: "DEC77 app.public_profile(): a member reads the same public profile as a guest",
    guest:
      "DEC77 app.public_profile(): a guest reads a visible profile and nothing of a hidden one",
  },
  "app.profile_listings(uuid, listing_status, text, uuid, integer)": {
    reads: "API018: a visible profile's public active or sold listing cards (task 4.7)",
    thirdParty: "DEC77 app.profile_listings(): a member gets the same public cards as a guest",
    guest: "DEC77 app.profile_listings(): a guest reads public cards only",
  },
  "app.profile_wanted(uuid)": {
    reads: "DEC88: a visible profile's active wanted requests (task 4.7)",
    thirdParty: "DEC77 app.profile_wanted(): a member gets the same active requests as a guest",
    guest: "DEC77 app.profile_wanted(): a guest reads active requests only",
  },
  "app.avatar_unpublish_files(uuid, uuid)": {
    reads:
      "avatar.publish: the public copies to remove for a member's avatars, worker only (task 4.7)",
    thirdParty: "DEC77 app.avatar_unpublish_files(): a member's identity changes nothing",
    guest:
      "DEC77 app.avatar_unpublish_files(): a guest reads the keys of avatars no longer eligible only",
  },
  "app.avatar_publish_files(uuid)": {
    reads:
      "avatar.publish: the private variants of an eligible avatar to copy, worker only (task 4.7)",
    thirdParty: "DEC77 app.avatar_publish_files(): a member's identity changes nothing",
    guest: "DEC77 app.avatar_publish_files(): a guest reads the files of an eligible avatar only",
  },
  "app.media_public_leftovers(integer)": {
    reads: "media.cleanup: the public copies of deleted images, worker only (task 4.7)",
    thirdParty: "DEC77 app.media_public_leftovers(): a member's identity changes nothing",
    guest:
      "DEC77 app.media_public_leftovers(): a guest reads the public keys of deleted images only",
  },
  "app.media_publish_files(uuid)": {
    reads:
      "media.publish: the private variants of an active listing to copy, worker only (task 4.2)",
    thirdParty: "DEC77 app.media_publish_files(): a member's identity changes nothing",
    guest: "DEC77 app.media_publish_files(): a guest reads the files of an active listing only",
  },
  "app.media_unpublish_files(uuid, uuid[])": {
    reads:
      "media.publish: the public copies to remove for a listing and its detached images, worker only (task 4.4)",
    thirdParty: "DEC77 app.media_unpublish_files(): a member's identity changes nothing",
    guest:
      "DEC77 app.media_unpublish_files(): a guest reads the keys of images no longer eligible only",
  },
  "app.rate_limit_check(text, bytea, integer, interval)": {
    reads: "the seconds left on one counter, keyed by a hash the server computes (task 2.4)",
    thirdParty: "DEC77 app.rate_limit_check(): a member's identity changes nothing",
    guest: "DEC77 app.rate_limit_check(): a guest reads one number for the given key",
  },
  "app.my_conversations(text, text, uuid, integer, uuid)": {
    reads:
      "API052: the session member's own inbox, DEC89 (task 5.1), with one member only (DEC104)",
    thirdParty:
      "DEC77 app.my_conversations(): another member's session reads only its own conversations",
    guest: "DEC77 app.my_conversations(): a guest is UNAUTHENTICATED",
  },
  "app.my_conversation_counts()": {
    reads: "API052's meta: the session member's own two counts (task 5.1)",
    thirdParty: "DEC77 app.my_conversation_counts(): another member's session counts only its own",
    guest: "DEC77 app.my_conversation_counts(): a guest is UNAUTHENTICATED",
  },
  "app.conversation_detail(uuid)": {
    reads: "API053: one conversation of the session member, either party (task 5.1)",
    thirdParty:
      "DEC77 app.conversation_detail(): a third party reads no row of another pair's conversation",
    guest: "DEC77 app.conversation_detail(): a guest is UNAUTHENTICATED",
  },
  "app.conversation_messages(uuid, bigint, bigint, integer)": {
    reads: "API054: a page of a conversation's messages for one of its parties (task 5.2)",
    thirdParty:
      "DEC77 app.conversation_messages(): a third party reads no message of another pair's conversation",
    guest: "DEC77 app.conversation_messages(): a guest is UNAUTHENTICATED",
  },
  "app.conversation_attachments(uuid, uuid[])": {
    reads: "API054: the images of a conversation's messages for one of its parties (task 5.3)",
    thirdParty:
      "DEC77 app.conversation_attachments(): a third party reads no attachment of another pair's conversation",
    guest: "DEC77 app.conversation_attachments(): a guest is UNAUTHENTICATED",
  },
  "app.chat_media_access(uuid, uuid)": {
    reads:
      "API041: the private w1200 key of a chat image for a party of its conversation (task 5.3)",
    thirdParty: "DEC77 app.chat_media_access(): a third party reads no key of another pair's image",
    guest: "DEC77 app.chat_media_access(): a guest is UNAUTHENTICATED",
  },
  "app.conversation_offers(uuid, uuid[])": {
    reads: "API054: the offer cards of a conversation's messages for one of its parties (task 5.5)",
    thirdParty:
      "DEC77 app.conversation_offers(): a third party reads no offer of another pair's conversation",
    guest: "DEC77 app.conversation_offers(): a guest is UNAUTHENTICATED",
  },
  "app.offer_detail(uuid)": {
    reads: "API058: one offer of a conversation of the reader (task 5.5)",
    thirdParty: "DEC77 app.offer_detail(): a third party reads no offer of another pair",
    guest: "DEC77 app.offer_detail(): a guest is UNAUTHENTICATED",
  },
  "app.my_offers(text, text, text, uuid, integer)": {
    reads: "API113: the member's sent or received offers (task 5.5)",
    thirdParty: "DEC77 app.my_offers(): a third party reads only their own offers",
    guest: "DEC77 app.my_offers(): a guest is UNAUTHENTICATED",
  },
  "app.conversation_deals(uuid, uuid[])": {
    reads: "API054: the deal cards of a conversation's messages for one of its parties (task 6.1)",
    thirdParty:
      "DEC77 app.conversation_deals(): a third party reads no deal of another pair's conversation",
    guest: "DEC77 app.conversation_deals(): a guest is UNAUTHENTICATED",
  },
  "app.deal_detail(uuid)": {
    reads: "API066 to API070: one deal of a conversation of the reader (task 6.1)",
    thirdParty: "DEC77 app.deal_detail(): a third party reads no deal of another pair",
    guest: "DEC77 app.deal_detail(): a guest is UNAUTHENTICATED",
  },
  "app.my_deals(text, text, uuid, integer)": {
    reads: "API067: the member's deals as seller and buyer (task 6.1)",
    thirdParty: "DEC77 app.my_deals(): a third party reads only their own deals",
    guest: "DEC77 app.my_deals(): a guest is UNAUTHENTICATED",
  },
  "app.deal_reviews_for(uuid[])": {
    reads:
      "API067, API068: the reader's review of each of their deals and the received one, its content once shown (task 6.2, DEC108 a)",
    thirdParty:
      "DEC77 app.deal_reviews_for(): a third party reads no review of another pair's deal",
    guest: "DEC77 app.deal_reviews_for(): a guest is UNAUTHENTICATED",
  },
  "app.member_ratings(uuid[])": {
    reads:
      "API017, API032, API043: the count and average of a visible profile's shown reviews (task 6.2, TC80)",
    thirdParty:
      "DEC77 app.member_ratings(): a third party counts only shown reviews, and a hidden profile has no row",
    guest: "DEC77 app.member_ratings(): a guest reads the same public rating as a member",
  },
  "app.profile_reviews(uuid, text, uuid, integer)": {
    reads:
      "API019: one page of a visible profile's shown reviews with their authors (task 6.2, DEC108)",
    thirdParty:
      "DEC77 app.profile_reviews(): a third party reads no review before it shows, and none of a hidden profile",
    guest: "DEC77 app.profile_reviews(): a guest reads the shown reviews only",
  },
  "app.my_blocks(text, uuid, integer)": {
    reads:
      "API064: the session member's own block list; a hidden member is the name only (task 5.7)",
    thirdParty: "DEC77 app.my_blocks(): another member's session reads only its own blocks",
    guest: "DEC77 app.my_blocks(): a guest is UNAUTHENTICATED",
  },
  "app.contact_blocked(uuid, uuid)": {
    reads:
      "DEC95 c: whether a block stops the session member from contacting this context's owner (task 5.7)",
    thirdParty: "DEC77 app.contact_blocked(): a third party reads false for another pair's block",
    guest: "DEC77 app.contact_blocked(): a guest reads false",
  },
  "app.role_grants(uuid)": {
    reads:
      "API100: role grants and their history with names, no email, for the owner role in a live admin session (task 7.1)",
    thirdParty: "DEC77 app.role_grants(): a third party without the owner role is FORBIDDEN",
    guest: "DEC77 app.role_grants(): a guest is UNAUTHENTICATED",
  },
  "app.my_whatsapp()": {
    reads: "API121: the session member's own WhatsApp number, or no row (DEC105)",
    thirdParty: "DEC77 app.my_whatsapp(): another member's session reads only its own number",
    guest: "DEC77 app.my_whatsapp(): a guest is UNAUTHENTICATED",
  },
  "app.whatsapp_state(uuid)": {
    reads:
      "DEC105 b and c: the session member's WhatsApp state in one of their conversations (no number)",
    thirdParty: "DEC77 app.whatsapp_state(): a third party reads no row",
    guest: "DEC77 app.whatsapp_state(): a guest is UNAUTHENTICATED",
  },
  "app.my_reports(text, text, uuid, integer)": {
    reads:
      "API074: the session member's own reports in the reporter's words, no evidence (task 7.2)",
    thirdParty: "DEC77 app.my_reports(): a third party reads only their own reports",
    guest: "DEC77 app.my_reports(): a guest is UNAUTHENTICATED",
  },
  "app.my_report(uuid)": {
    reads: "API075: one of the session member's own reports, else no row (task 7.2)",
    thirdParty: "DEC77 app.my_report(): a third party reads no row",
    guest: "DEC77 app.my_report(): a guest is UNAUTHENTICATED",
  },
  "app.deal_received_review_ids(uuid[])": {
    reads:
      "DEC110 k: the id of the other party's shown review of the member's own deals (task 7.2)",
    thirdParty:
      "DEC77 app.deal_received_review_ids(): a third party reads no row of another pair's deal",
    guest: "DEC77 app.deal_received_review_ids(): a guest is UNAUTHENTICATED",
  },
  "app.admin_reports(text, text, text, uuid, integer)": {
    reads:
      "API083: the report queue of the session's staff member, cases they may review only (task 7.3)",
    thirdParty: "DEC77 app.admin_reports(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_reports(): a guest is UNAUTHENTICATED",
  },
  "app.admin_report_counts()": {
    reads:
      "the open cases a staff member may review, and for the owner role the cases nobody may review (task 7.3)",
    thirdParty: "DEC77 app.admin_report_counts(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_report_counts(): a guest is UNAUTHENTICATED",
  },
  "app.admin_home_counts()": {
    reads:
      "the panel's numbers, each what the staff member may open, and whether an active moderator exists (task m3)",
    thirdParty: "DEC77 app.admin_home_counts(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_home_counts(): a guest is UNAUTHENTICATED",
  },
  "app.admin_report(uuid)": {
    reads:
      "API084: one case with the reporter's name and the member's account now, for a staff member who may review it (task 7.3)",
    thirdParty: "DEC77 app.admin_report(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_report(): a guest is UNAUTHENTICATED",
  },
  "app.admin_report_evidence(uuid)": {
    reads:
      "API084: the evidence captured with a report, for a staff member who may review the case (task 7.3)",
    thirdParty: "DEC77 app.admin_report_evidence(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_report_evidence(): a guest is UNAUTHENTICATED",
  },
  "app.admin_report_related(uuid)": {
    reads:
      "DEC112 w: the other reports on a case's target the staff member may review, without reporters (task 7.3)",
    thirdParty: "DEC77 app.admin_report_related(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_report_related(): a guest is UNAUTHENTICATED",
  },
  "app.admin_accounts(text, uuid, text, text, text, uuid, integer)": {
    reads:
      "API087: the members a staff member may find, no email; without a search the restricted ones only (task 7.4)",
    thirdParty: "DEC77 app.admin_accounts(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_accounts(): a guest is UNAUTHENTICATED",
  },
  "app.admin_account(uuid)": {
    reads:
      "one member for a staff member who may see them, the email for the owner role only (task 7.4)",
    thirdParty: "DEC77 app.admin_account(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_account(): a guest is UNAUTHENTICATED",
  },
  "app.admin_account_reports(uuid)": {
    reads: "DEC114 z: the open cases about a member that the staff member may review (task 7.4)",
    thirdParty: "DEC77 app.admin_account_reports(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_account_reports(): a guest is UNAUTHENTICATED",
  },
  "app.admin_account_history(uuid, integer)": {
    reads: "DEC114 s: the moderation actions on a member and their content (task 7.4)",
    thirdParty: "DEC77 app.admin_account_history(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_account_history(): a guest is UNAUTHENTICATED",
  },
  "app.my_restriction()": {
    reads:
      "DEC114 m: the reason the session's member was told for the running restriction (task 7.4)",
    thirdParty: "DEC77 app.my_restriction(): a third party reads only their own, so no row",
    guest: "DEC77 app.my_restriction(): a guest is UNAUTHENTICATED",
  },
  "app.admin_report_reviewers(uuid)": {
    reads: "DEC112 e: the reviewers the owner may assign a case to (task 7.3)",
    thirdParty:
      "DEC77 app.admin_report_reviewers(): a third party without the owner role is FORBIDDEN",
    guest: "DEC77 app.admin_report_reviewers(): a guest is UNAUTHENTICATED",
  },
  "app.admin_contents(text, text, listing_status, text, uuid, integer)": {
    reads:
      "API089 and the page's tabs: the listings, requests or shown reviews a staff member may see (task 7.5)",
    thirdParty: "DEC77 app.admin_contents(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_contents(): a guest is UNAUTHENTICATED",
  },
  "app.admin_content(text, uuid)": {
    reads:
      "one listing, request or shown review for a staff member who may see its owner (task 7.5)",
    thirdParty: "DEC77 app.admin_content(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_content(): a guest is UNAUTHENTICATED",
  },
  "app.admin_content_reports(text, uuid)": {
    reads: "DEC115 d: the open cases on a content that the staff member may review (task 7.5)",
    thirdParty: "DEC77 app.admin_content_reports(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_content_reports(): a guest is UNAUTHENTICATED",
  },
  "app.admin_content_history(text, uuid)": {
    reads: "DEC115 z: the hidings of a content and their liftings (task 7.5)",
    thirdParty: "DEC77 app.admin_content_history(): a third party without a role is FORBIDDEN",
    guest: "DEC77 app.admin_content_history(): a guest is UNAUTHENTICATED",
  },
  "app.moderatable_targets(text, uuid[])": {
    reads:
      "DEC115 s: which targets the reader may act on as staff, for «راجع في الإدارة» (task 7.5)",
    thirdParty: "DEC77 app.moderatable_targets(): a third party without a role reads no row",
    guest: "DEC77 app.moderatable_targets(): a guest is UNAUTHENTICATED",
  },
  "app.my_hidden_content(text, uuid[])": {
    reads:
      "DEC115 w: the reason the session's member was told for their own hidden content (task 7.5)",
    thirdParty:
      "DEC77 app.my_hidden_content(): a third party reads no row of another member's content",
    guest: "DEC77 app.my_hidden_content(): a guest is UNAUTHENTICATED",
  },
  "app.accounts_due()": {
    reads:
      "account.purge and pnpm retention:check: the ids of the accounts whose 30 days have passed, worker only (task 8.1)",
    thirdParty: "DEC77 app.accounts_due(): a member's identity changes nothing",
    guest: "DEC77 app.accounts_due(): a guest and the web app cannot call it",
  },
};
