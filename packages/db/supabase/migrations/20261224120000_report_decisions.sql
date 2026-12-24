-- Task 7.3 (plan/task-7.3.md, DEC112, DEC113): the report queue and the decisions, for the owner
-- and the moderator. API083 to API086 (FR54, FR67 without appeals, UC21, BR11, BR17, BR36, DEC29,
-- DEC39, DEC109, SEC09, NFR12, NFR18, TC18, TC48, TC57, TC76).
--  1. public.moderation_log (DEC112 t, the ModerationAction entity of v3 chapter 08; the name
--     moderation_action is already the enum's): the history of moderation actions, apart from the
--     audit: who, what, on whom, from which report, the reviewer's own reason (never shown to the
--     member), the reason the member is told (DEC112 h) and the length of a suspension. RLS on,
--     no grant. public.report gets the decision columns of a closed case.
--  2. Who reviews a case (DEC112 d): a staff member who is neither its reporter nor the member
--     behind it; a case about a staff member is for the owner role only. app.report_reviewer_allowed
--     decides for the queue, the case, the assignment and the decision; a case nobody may review is
--     counted for the owner, with no detail (app.admin_report_counts).
--  3. Reads (DEC77): app.admin_reports (API083, DEC112 l), app.admin_report_counts,
--     app.admin_report (API084), app.admin_report_evidence, app.admin_report_related (DEC112 w),
--     app.admin_report_reviewers (the owner's assignment list). app.open_report_case writes
--     report.case_viewed in the audit at each opening (SEC09, DEC112 y).
--  4. API085 app.assign_report (DEC112 e): the owner assigns any allowed reviewer, a moderator
--     takes the case for themselves only; received becomes in_review.
--  5. API086 app.decide_report with the shared internal actions app.warn_member,
--     app.hide_content and app.restrict_account (DEC112 a, reused by tasks 7.4 and 7.5): one
--     transaction for the decision, the action, the audit and the notices. DEC112 c: which
--     decision fits which target; d: ban for the owner role only, never the last active owner;
--     w: a decision on a listing, a request, a review or a message closes every open report on the
--     same target; DEC113: a suspension of a suspended account only extends it, a banned account
--     takes neither; RL12.
--  6. Notices (DEC112 z and h): report.closed for each reporter (fixed text, the reports email
--     group); moderation.warned and moderation.content_hidden in-app, moderation.suspended and
--     moderation.banned with a required email. The member is told the reason chosen by the
--     reviewer and the contact address, never the reviewer's text or anything about the reporter
--     (BR17). app.my_notifications and app.notification_email return the reason and the end.
--  7. app.end_admin_sessions accepts account_restricted: a suspended or banned staff member's
--     admin sessions end with the decision.
-- Privacy: the reviewer's reason, the report's details and the evidence never go to email, logs,
-- notifications or the audit.

-- 1a. The history of moderation actions.
create table public.moderation_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profile (id),
  action public.moderation_action not null,
  -- What the action changed: a member, or one of their listings, requests or reviews.
  target_type text not null,
  target_id uuid not null,
  -- The member it concerns (the owner of the content, or the member themselves).
  target_user_id uuid not null references public.profile (id),
  report_id uuid references public.report (id),
  -- The reviewer's reason (AdminReason): for the staff only, never in a notice (DEC112 h).
  reason text not null,
  -- DEC112 h: the reason the member is told, from the report reasons of the target type.
  notice_reason public.report_reason,
  suspend_days smallint,
  ends_at timestamptz,
  -- Chapter 08: a reversible action keeps the state it replaced (a suspension or a ban: the
  -- account's status and end before it), for task 7.4's reversal; reversed_at is set then.
  previous_status public.account_status,
  previous_until timestamptz,
  reversed_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default app.app_now(),
  constraint moderation_log_target_type check (
    target_type in ('listing', 'wanted', 'review', 'user')
  ),
  constraint moderation_log_target_fits check (
    case action::text
      when 'hide_content' then target_type in ('listing', 'wanted', 'review')
      when 'unhide_content' then target_type in ('listing', 'wanted', 'review')
      when 'warning' then target_type = 'user'
      when 'suspend' then target_type = 'user'
      when 'unsuspend' then target_type = 'user'
      when 'ban' then target_type = 'user'
      when 'unban' then target_type = 'user'
      else true
    end
  ),
  constraint moderation_log_reason check (
    reason = app.normalize_text(reason) and pg_catalog.char_length(reason) between 1 and 2000
  ),
  -- DEC57: a suspension lasts 7 or 30 days and keeps its end; nothing else has either.
  constraint moderation_log_suspension check (
    (action = 'suspend') = (suspend_days is not null)
    and (suspend_days is null or suspend_days in (7, 30))
    and (action = 'suspend') = (ends_at is not null)
  ),
  constraint moderation_log_previous check (
    (action in ('suspend', 'ban')) = (previous_status is not null)
    and (previous_until is null or previous_status = 'suspended')
  ),
  constraint moderation_log_version check (version >= 1)
);
alter table public.moderation_log enable row level security;
comment on table public.moderation_log is
  'Task 7.3, DEC112 t: the history of moderation actions, apart from the audit (RLS on, no grant).';
create index moderation_log_target_user on public.moderation_log (target_user_id, created_at desc);
create index moderation_log_report on public.moderation_log (report_id);

-- 1b. A closed case keeps its decision, the reviewer's reason, the reason told to the member and
-- the reviewer. Rows closed before this task (none outside tests and review data) have no
-- decision: a decision always comes with a closure, not the other way round.
alter table public.report
  add column decision public.report_decision,
  add column decision_reason text,
  add column notice_reason public.report_reason,
  add column decided_by uuid references public.profile (id),
  add column moderation_action_id uuid references public.moderation_log (id);
alter table public.report
  add constraint report_decision_closed check (
    (decision is null or closed_at is not null)
    and (decision is null) = (decision_reason is null)
    and (decision is null) = (decided_by is null)
    and (decision is null or (decision = 'dismiss') = (status = 'dismissed'))
    and (decision_reason is null or (
      decision_reason = app.normalize_text(decision_reason)
      and pg_catalog.char_length(decision_reason) between 1 and 2000))
    and (notice_reason is null or decision is not null)
  );
-- The open cases of a target (DEC112 w) and the closed queue, newest first (DEC112 l).
create index report_target_open on public.report (target_type, target_id) where closed_at is null;
create index report_closed_at on public.report (closed_at desc, id desc) where closed_at is not null;

-- 1c. DEC112 c: which decision fits which target type. Immutable, shared by the decision and
-- the tests (packages/domain/src/moderation.ts holds the same table).
create function app.report_decision_allowed(
  p_type public.report_target_type,
  p_decision public.report_decision
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_decision::text
           when 'hide_content' then p_type::text in ('listing', 'wanted', 'review')
           else true
         end
$$;
comment on function app.report_decision_allowed(public.report_target_type, public.report_decision) is
  'DEC112 c: hide_content for listings, requests and reviews only; the other decisions for every type.';
revoke all on function app.report_decision_allowed(public.report_target_type, public.report_decision)
  from public;

-- 1d. DEC112 b: the account state now (as DEC87): a suspension whose end has come is active.
create function app.account_state_at(
  p_status public.account_status,
  p_until timestamptz,
  p_now timestamptz
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when p_status = 'banned' then 'banned'
           when p_status = 'suspended' and p_until > p_now then 'suspended'
           else 'active'
         end
$$;
revoke all on function app.account_state_at(public.account_status, timestamptz, timestamptz) from public;

-- 1e. An admin session may end because the account was suspended or banned (task 7.3).
alter table app.admin_session drop constraint admin_session_end;
alter table app.admin_session
  add constraint admin_session_end check (
    (ended_at is null) = (end_reason is null)
    and (end_reason is null
      or end_reason in ('expired', 'idle', 'role_revoked', 'account_restricted'))
  );

-- 2a. Whether a member holds an active staff role, and the owner role (internal).
create function app.holds_staff_role(p_member uuid, p_owner_only boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.role_grant g
     where g.user_id = p_member and g.revoked_at is null
       and (not p_owner_only or g.role = 'owner')
  )
$$;
revoke all on function app.holds_staff_role(uuid, boolean) from public;

-- 2b. DEC112 d: whether a staff member may review a case: not its reporter, not the member
-- behind it, and the owner role for a case about a staff member. Internal.
create function app.report_reviewer_allowed(p_reviewer uuid, p_reporter uuid, p_target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_reviewer is not null
     and p_reviewer <> p_reporter
     and p_reviewer is distinct from p_target_user
     and app.holds_staff_role(p_reviewer, false)
     and (p_target_user is null
          or not app.holds_staff_role(p_target_user, false)
          or app.holds_staff_role(p_reviewer, true))
$$;
revoke all on function app.report_reviewer_allowed(uuid, uuid, uuid) from public;

-- 2c. A staff member who can work now: an account active now, not awaiting deletion nor deleted.
create function app.staff_available(p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.account_control c
      join public.profile p on p.id = c.user_id
     where c.user_id = p_member
       and c.deletion_requested_at is null
       and p.deleted_at is null
       and app.account_state_at(c.status, c.suspended_until, app.app_now()) = 'active'
  )
$$;
revoke all on function app.staff_available(uuid) from public;

-- 2d. DEC112 d (owner edit 2): a case nobody may review now. Internal.
create function app.report_needs_reviewer(p_reporter uuid, p_target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.role_grant g
     where g.revoked_at is null
       and app.staff_available(g.user_id)
       and app.report_reviewer_allowed(g.user_id, p_reporter, p_target_user)
  )
$$;
revoke all on function app.report_needs_reviewer(uuid, uuid) from public;

-- 2e. The current state of a report's target (DEC112: «الحالة الآن»): visible, hidden by
-- moderation, unavailable (archived, closed, its owner hidden or deleted, a review not yet
-- shown), or null for a conversation or a message (no public page). Internal.
create function app.report_target_now(p_type public.report_target_type, p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
begin
  if p_type = 'listing' then
    if app.public_listing_visible(p_id) then return 'visible'; end if;
    if exists (select 1 from public.listing l where l.id = p_id and l.moderation_hidden_at is not null)
    then return 'hidden'; end if;
    return 'unavailable';
  elsif p_type = 'wanted' then
    if app.public_wanted_visible(p_id) then return 'visible'; end if;
    if exists (select 1 from public.wanted_request w
                where w.id = p_id and w.moderation_hidden_at is not null)
    then return 'hidden'; end if;
    return 'unavailable';
  elsif p_type = 'review' then
    if exists (select 1 from public.review r where r.id = p_id and r.moderation_hidden_at is not null)
    then return 'hidden'; end if;
    if app.review_public(p_id, v_now) then return 'visible'; end if;
    return 'unavailable';
  elsif p_type = 'user' then
    if exists (select 1 from public.profile p
                where p.id = p_id and not p.hidden_from_public and p.deleted_at is null)
    then return 'visible'; end if;
    return 'unavailable';
  end if;
  return null;
end;
$$;
revoke all on function app.report_target_now(public.report_target_type, uuid) from public;

-- 3a. API083 (DEC112 l): the cases the session's staff member may review. p_status null: the open
-- ones (received and in_review), oldest first; received or in_review alone, oldest first;
-- actioned or dismissed, newest closure first. p_assigned: me, unassigned or any. The cursor is
-- (created_at or closed_at as text, id). open_on_target counts the open reports on the same
-- target, this one included, visible to the caller or not (a number only).
create function app.admin_reports(
  p_status text,
  p_assigned text,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  report_id uuid,
  target_type text,
  target_id uuid,
  target_user_id uuid,
  target_label text,
  reason text,
  status text,
  assigned_to uuid,
  assigned_name text,
  created_at timestamptz,
  closed_at timestamptz,
  version integer,
  open_on_target integer,
  sort_key text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  -- coalesce: a null status (the open cases) must be false, or the order and the cursor vanish.
  v_closed boolean := coalesce(p_status in ('actioned', 'dismissed'), false);
  v_after timestamptz;
begin
  if p_status is not null and p_status not in ('received', 'in_review', 'actioned', 'dismissed') then
    perform app.raise_api_error('BAD_REQUEST', 'status', 'invalid_value');
  end if;
  if p_assigned is not null and p_assigned not in ('me', 'unassigned', 'any') then
    perform app.raise_api_error('BAD_REQUEST', 'assigned', 'invalid_value');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'limit', 'out_of_range');
  end if;
  if (p_after_key is null) <> (p_after_id is null) then
    perform app.raise_api_error('INVALID_CURSOR');
  end if;
  if p_after_key is not null then
    begin
      v_after := p_after_key::timestamptz;
    exception when others then
      perform app.raise_api_error('INVALID_CURSOR');
    end;
  end if;

  return query
  select r.id, r.target_type::text, r.target_id, r.target_user_id, r.target_label, r.reason::text,
         r.status::text, r.assigned_to, ap.display_name, r.created_at, r.closed_at, r.version,
         (select pg_catalog.count(*)::integer from public.report o
           where o.target_type = r.target_type and o.target_id = r.target_id
             and o.closed_at is null),
         case when v_closed then r.closed_at::text else r.created_at::text end
    from public.report r
    left join public.profile ap on ap.id = r.assigned_to
   where app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)
     and (case when p_status is null then r.status in ('received', 'in_review')
               else r.status::text = p_status end)
     and (coalesce(p_assigned, 'any') = 'any'
          or (p_assigned = 'me' and r.assigned_to = v_staff)
          or (p_assigned = 'unassigned' and r.assigned_to is null))
     and (p_after_id is null
          or (v_closed and (r.closed_at, r.id) < (v_after, p_after_id))
          or (not v_closed and (r.created_at, r.id) > (v_after, p_after_id)))
   order by case when v_closed then r.closed_at end desc,
            case when v_closed then r.id end desc,
            case when not v_closed then r.created_at end asc,
            case when not v_closed then r.id end asc
   limit p_limit;
end;
$$;
comment on function app.admin_reports(text, text, text, uuid, integer) is
  'Task 7.3, API083, DEC112 d and l: the report cases the session''s staff member may review.';
revoke all on function app.admin_reports(text, text, text, uuid, integer) from public;
grant execute on function app.admin_reports(text, text, text, uuid, integer) to souq_web;

-- 3b. The panel's numbers: the open cases the staff member may review, and for the owner role
-- the open cases nobody may review now (DEC112 d, owner edit 2), a count with no detail; null
-- for a moderator.
create function app.admin_report_counts()
returns table (open_count integer, needs_reviewer integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_owner boolean := app.holds_staff_role(v_staff, true);
begin
  return query
  select (select pg_catalog.count(*)::integer from public.report r
           where r.closed_at is null
             and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)),
         case when v_owner then
           (select pg_catalog.count(*)::integer from public.report r
             where r.closed_at is null
               and app.report_needs_reviewer(r.reporter_id, r.target_user_id))
         end;
end;
$$;
comment on function app.admin_report_counts() is
  'Task 7.3, DEC112 d: open cases the staff member may review, and the owner''s count of cases nobody may review.';
revoke all on function app.admin_report_counts() from public;
grant execute on function app.admin_report_counts() to souq_web;

-- 3c. SEC09, DEC112 y: opening a case is audited, each time, without content. NOT_FOUND for a
-- case the staff member may not review (an unknown id, their own report, a case about them, a
-- moderator and a case about a staff member). Keeps the admin session alive.
create function app.open_report_case(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
begin
  if p_id is null or not exists (
    select 1 from public.report r
     where r.id = p_id and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)
  ) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  perform app.audit('report.case_viewed', 'report', p_id);
end;
$$;
comment on function app.open_report_case(uuid) is
  'Task 7.3, API084, SEC09, DEC112 y: audits the opening of a case the staff member may review.';
revoke all on function app.open_report_case(uuid) from public;
grant execute on function app.open_report_case(uuid) to souq_web;

-- 3d. API084: one case, or no row for a case the staff member may not review. With the reporter's
-- displayed name (DEC112 k: for the reviewer only), the decision of a closed case, the target's
-- state now and the account state now of the member behind it (DEC112 w, DEC113).
create function app.admin_report(p_id uuid)
returns table (
  report_id uuid,
  target_type text,
  target_id uuid,
  target_user_id uuid,
  target_user_name text,
  target_user_staff boolean,
  target_user_owner boolean,
  target_label text,
  target_now text,
  reason text,
  details text,
  status text,
  assigned_to uuid,
  assigned_name text,
  reporter_id uuid,
  reporter_name text,
  created_at timestamptz,
  closed_at timestamptz,
  version integer,
  decision text,
  decision_reason text,
  notice_reason text,
  decided_by uuid,
  decided_by_name text,
  account_state text,
  suspended_until timestamptz,
  deletion_requested boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_now timestamptz := app.app_now();
begin
  return query
  select r.id, r.target_type::text, r.target_id, r.target_user_id,
         case when tp.deleted_at is null then tp.display_name end,
         app.holds_staff_role(r.target_user_id, false),
         app.holds_staff_role(r.target_user_id, true),
         r.target_label,
         app.report_target_now(r.target_type, r.target_id),
         r.reason::text, r.details, r.status::text, r.assigned_to, ap.display_name,
         r.reporter_id,
         case when rp.deleted_at is null then rp.display_name end,
         r.created_at, r.closed_at, r.version, r.decision::text, r.decision_reason,
         r.notice_reason::text, r.decided_by, dp.display_name,
         app.account_state_at(c.status, c.suspended_until, v_now),
         case when app.account_state_at(c.status, c.suspended_until, v_now) = 'suspended'
              then c.suspended_until end,
         c.deletion_requested_at is not null
    from public.report r
    join public.profile rp on rp.id = r.reporter_id
    left join public.profile tp on tp.id = r.target_user_id
    left join public.account_control c on c.user_id = r.target_user_id
    left join public.profile ap on ap.id = r.assigned_to
    left join public.profile dp on dp.id = r.decided_by
   where r.id = p_id
     and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id);
end;
$$;
comment on function app.admin_report(uuid) is
  'Task 7.3, API084, DEC112 d, k and w: one case for a staff member who may review it, else no row.';
revoke all on function app.admin_report(uuid) from public;
grant execute on function app.admin_report(uuid) to souq_web;

-- 3e. API084's evidence (TC76, NFR18): the items captured with the report, for a staff member who
-- may review the case; anything else no row. Never more than the report holds (DEC43, DEC60).
create function app.admin_report_evidence(p_id uuid)
returns table (
  evidence_id uuid,
  item_position smallint,
  captured_at timestamptz,
  content jsonb,
  message_seq bigint,
  is_reported boolean,
  media_ids uuid[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
begin
  return query
  select e.id, e.position, e.captured_at, e.content, e.message_seq, e.is_reported, e.media_ids
    from public.report_evidence e
    join public.report r on r.id = e.report_id
   where e.report_id = p_id
     and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)
   order by e.position;
end;
$$;
comment on function app.admin_report_evidence(uuid) is
  'Task 7.3, API084, TC76, NFR18: the evidence of one case, for a staff member who may review it.';
revoke all on function app.admin_report_evidence(uuid) from public;
grant execute on function app.admin_report_evidence(uuid) to souq_web;

-- 3f. DEC112 w (owner edit 1): the other reports on the same target that the staff member may
-- review, oldest first, with no reporter.
create function app.admin_report_related(p_id uuid)
returns table (
  report_id uuid,
  reason text,
  status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
begin
  return query
  select o.id, o.reason::text, o.status::text, o.created_at
    from public.report r
    join public.report o
      on o.target_type = r.target_type and o.target_id = r.target_id and o.id <> r.id
   where r.id = p_id
     and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)
     and app.report_reviewer_allowed(v_staff, o.reporter_id, o.target_user_id)
   order by o.created_at, o.id
   limit 50;
end;
$$;
comment on function app.admin_report_related(uuid) is
  'Task 7.3, DEC112 w: the other reports on a case''s target that the staff member may review.';
revoke all on function app.admin_report_related(uuid) from public;
grant execute on function app.admin_report_related(uuid) to souq_web;

-- 3g. DEC112 e: the reviewers the owner may assign a case to (allowed and available now), with
-- their names and roles, no email. A moderator gets FORBIDDEN (they take a case for themselves).
create function app.admin_report_reviewers(p_id uuid)
returns table (
  user_id uuid,
  display_name text,
  role text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner uuid := app.staff_read_actor(true);
begin
  return query
  select distinct on (g.user_id) g.user_id, p.display_name, g.role::text
    from public.report r
    join public.role_grant g on g.revoked_at is null
    join public.profile p on p.id = g.user_id
   where r.id = p_id
     and app.report_reviewer_allowed(v_owner, r.reporter_id, r.target_user_id)
     and app.staff_available(g.user_id)
     and app.report_reviewer_allowed(g.user_id, r.reporter_id, r.target_user_id)
   order by g.user_id, (g.role = 'owner') desc;
end;
$$;
comment on function app.admin_report_reviewers(uuid) is
  'Task 7.3, API085, DEC112 e: the reviewers the owner may assign a case to, names and roles only.';
revoke all on function app.admin_report_reviewers(uuid) from public;
grant execute on function app.admin_report_reviewers(uuid) to souq_web;

-- 4. API085 (DEC112 e). Order: the staff checks; the case the caller may review (else NOT_FOUND);
-- a moderator assigns themselves only (FORBIDDEN), the owner any reviewer allowed for the case
-- and available now (VALIDATION_FAILED reviewer_id not_eligible); the case row FOR UPDATE; open
-- (else STATE_CONFLICT) and the expected version (else STATE_CONFLICT); RL12. received becomes
-- in_review; the same reviewer again changes nothing. Audit report.assigned, no notice (DEC112 z).
create function app.assign_report(p_id uuid, p_reviewer uuid, p_expected_version integer)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
  v_owner boolean := app.holds_staff_role(v_staff, true);
  v_row record;
begin
  if p_id is null or p_reviewer is null or p_expected_version is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  select r.reporter_id, r.target_user_id into v_row from public.report r where r.id = p_id;
  if not found or not app.report_reviewer_allowed(v_staff, v_row.reporter_id, v_row.target_user_id)
  then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if not v_owner and p_reviewer <> v_staff then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  if not app.staff_available(p_reviewer)
     or not app.report_reviewer_allowed(p_reviewer, v_row.reporter_id, v_row.target_user_id) then
    perform app.raise_api_error('VALIDATION_FAILED', 'reviewer_id', 'not_eligible');
  end if;

  select r.status, r.version, r.assigned_to into v_row from public.report r where r.id = p_id for update;
  if v_row.status not in ('received', 'in_review') or v_row.version <> p_expected_version then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  if v_row.assigned_to is not distinct from p_reviewer and v_row.status = 'in_review' then
    return;
  end if;

  perform app.rate_limit_take('RL12:minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_staff::text, 'UTF8')), 60, '1 minute');
  update public.report r
     set assigned_to = p_reviewer, status = 'in_review', version = r.version + 1,
         updated_at = app.app_now()
   where r.id = p_id;
  perform app.audit('report.assigned', 'report', p_id);
end;
$$;
comment on function app.assign_report(uuid, uuid, integer) is
  'Task 7.3, API085, DEC112 e, RL12: assigns a case (the owner any allowed reviewer, a moderator themselves).';
revoke all on function app.assign_report(uuid, uuid, integer) from public;
grant execute on function app.assign_report(uuid, uuid, integer) to souq_web;

-- 5a. DEC112 h: the notice reason of a decision, or VALIDATION_FAILED on notice_reason: none for
-- a dismissal (not_allowed), required otherwise, and fitting the report's target type (DEC110 n).
create function app.notice_reason_of(
  p_type public.report_target_type,
  p_decision public.report_decision,
  p_notice text
)
returns public.report_reason
language plpgsql
stable
set search_path = ''
as $$
declare
  v_reason public.report_reason;
begin
  if p_decision = 'dismiss' then
    if p_notice is not null then
      perform app.raise_api_error('VALIDATION_FAILED', 'notice_reason', 'not_allowed');
    end if;
    return null;
  end if;
  if p_notice is null then
    perform app.raise_api_error('VALIDATION_FAILED', 'notice_reason', 'required');
  end if;
  if p_notice not in ('inappropriate_content', 'fraud', 'illegal_goods', 'harassment', 'spam',
                      'misleading_price', 'other') then
    perform app.raise_api_error('BAD_REQUEST', 'notice_reason', 'invalid_value');
  end if;
  v_reason := p_notice::public.report_reason;
  if not app.report_reason_allowed(p_type, v_reason) then
    perform app.raise_api_error('VALIDATION_FAILED', 'notice_reason', 'not_allowed_for_target');
  end if;
  return v_reason;
end;
$$;
revoke all on function app.notice_reason_of(public.report_target_type, public.report_decision, text)
  from public;

-- 5b. A warning (internal, shared with task 7.4): the action and the in-app notice. The member's
-- account changes nothing (DEC39: a warning cancels nothing).
create function app.warn_member(
  p_actor uuid,
  p_user uuid,
  p_reason text,
  p_notice_reason public.report_reason,
  p_report uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
                                        report_id, reason, notice_reason, created_at)
  values (p_actor, 'warning', 'user', p_user, p_user, p_report, p_reason, p_notice_reason,
          app.app_now())
  returning id into v_id;
  perform app.notify(p_user, 'moderation.warned', 'account', v_id, 'moderation:' || v_id::text);
  return v_id;
end;
$$;
revoke all on function app.warn_member(uuid, uuid, text, public.report_reason, uuid) from public;

-- 5c. Hiding a listing, a request or a review (internal, shared with task 7.5): its row FOR
-- UPDATE, STATE_CONFLICT when it is already hidden, then hidden with a new version. A listing's
-- public image copies are removed by media.publish (SEC08); the offer triggers of task 5.5
-- cancel the pending offers of a hidden listing or request in this transaction. The owner of the
-- content gets the in-app notice. Returns the action.
create function app.hide_content(
  p_actor uuid,
  p_type text,
  p_id uuid,
  p_reason text,
  p_notice_reason public.report_reason,
  p_report uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_owner uuid;
  v_hidden timestamptz;
  v_version integer;
  v_id uuid;
begin
  if p_type = 'listing' then
    select l.seller_id, l.moderation_hidden_at into v_owner, v_hidden
      from public.listing l where l.id = p_id for update;
  elsif p_type = 'wanted' then
    select w.requester_id, w.moderation_hidden_at into v_owner, v_hidden
      from public.wanted_request w where w.id = p_id for update;
  elsif p_type = 'review' then
    select r.author_id, r.moderation_hidden_at into v_owner, v_hidden
      from public.review r where r.id = p_id for update;
  else
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if v_owner is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_hidden is not null then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  if p_type = 'listing' then
    update public.listing l
       set moderation_hidden_at = v_now, version = l.version + 1, updated_at = v_now
     where l.id = p_id
    returning l.version into v_version;
    perform app.enqueue_job('media.publish', pg_catalog.jsonb_build_object('listing_id', p_id),
      'media.publish:' || p_id::text || ':' || v_version::text);
  elsif p_type = 'wanted' then
    update public.wanted_request w
       set moderation_hidden_at = v_now, version = w.version + 1, updated_at = v_now
     where w.id = p_id;
  else
    update public.review r
       set moderation_hidden_at = v_now, moderation_reason = p_notice_reason::text,
           version = r.version + 1
     where r.id = p_id;
  end if;

  insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
                                        report_id, reason, notice_reason, created_at)
  values (p_actor, 'hide_content', p_type, p_id, v_owner, p_report, p_reason, p_notice_reason, v_now)
  returning id into v_id;
  perform app.notify(v_owner, 'moderation.content_hidden', 'account', v_id,
    'moderation:' || v_id::text);
  return v_id;
end;
$$;
revoke all on function app.hide_content(uuid, text, uuid, text, public.report_reason, uuid) from public;

-- 5d. A suspension or a ban (internal, shared with task 7.4). Order: the account row FOR UPDATE
-- (chapter 07); FORBIDDEN for the last active owner (DEC112 d); DEC113 (STATE_CONFLICT): a banned
-- account takes neither, a suspended one only a suspension that ends later, which replaces it, or
-- a ban; then the account, DEC39's cancellations (account_restricted), the end of its admin
-- sessions, the action, the audit and the notice with its required email. p_days 7 or 30 for a
-- suspension, null for a ban. Returns the action.
create function app.restrict_account(
  p_actor uuid,
  p_user uuid,
  p_action text,
  p_days integer,
  p_reason text,
  p_notice_reason public.report_reason,
  p_report uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_status public.account_status;
  v_until timestamptz;
  v_state text;
  v_ends timestamptz;
  v_id uuid;
begin
  if p_action not in ('suspend', 'ban')
     or (p_action = 'suspend') <> (p_days is not null)
     or (p_days is not null and p_days not in (7, 30)) then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  select c.status, c.suspended_until into v_status, v_until
    from public.account_control c where c.user_id = p_user for update;
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  -- DEC112 d: never the last active owner (no other owner whose account works now).
  if app.holds_staff_role(p_user, true) and not exists (
    select 1 from public.role_grant g
     where g.role = 'owner' and g.revoked_at is null and g.user_id <> p_user
       and app.staff_available(g.user_id)
  ) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  v_state := app.account_state_at(v_status, v_until, v_now);
  v_ends := case when p_action = 'suspend' then v_now + pg_catalog.make_interval(days => p_days) end;
  -- DEC113.
  if v_state = 'banned' or (v_state = 'suspended' and p_action = 'suspend' and v_ends <= v_until)
  then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  update public.account_control c
     set status = case when p_action = 'ban' then 'banned' else 'suspended' end::public.account_status,
         suspended_until = v_ends,
         version = c.version + 1,
         updated_at = v_now
   where c.user_id = p_user;
  perform app.cancel_pending_for_account(p_user, 'account_restricted');
  perform app.end_admin_sessions(p_user, 'account_restricted');

  insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
                                     report_id, reason, notice_reason, suspend_days, ends_at,
                                     previous_status, previous_until, created_at)
  values (p_actor, p_action::public.moderation_action, 'user', p_user, p_user, p_report, p_reason,
          p_notice_reason, p_days, v_ends, v_status,
          case when v_status = 'suspended' then v_until end, v_now)
  returning id into v_id;
  perform app.audit(case when p_action = 'ban' then 'account.banned' else 'account.suspended' end,
    'profile', p_user, v_id,
    case when p_days is null then '{}'::jsonb else pg_catalog.jsonb_build_object('days', p_days) end);
  perform app.notify(p_user,
    case when p_action = 'ban' then 'moderation.banned' else 'moderation.suspended' end,
    'account', v_id, 'moderation:' || v_id::text);
  return v_id;
end;
$$;
revoke all on function app.restrict_account(uuid, uuid, text, integer, text, public.report_reason, uuid)
  from public;

-- 5e. API086. Order:
--  1. app.staff_actor (the active member with its account lock, the role, the live admin session).
--     The server checked the 5-minute reauthentication window (staff_reauth, DEC112 d).
--  2. The input: the decision (BAD_REQUEST), the reviewer's reason (AdminReason).
--  3. The case the caller may review (else NOT_FOUND); the decision fits the target type
--     (VALIDATION_FAILED decision not_allowed_for_target, DEC112 c); ban for the owner role only
--     (FORBIDDEN, TC57); the notice reason (DEC112 h).
--  4. Chapter 07: the member's account row FOR UPDATE (an account decision), then the case and
--     the other open reports on the same target FOR UPDATE in id order (DEC112 w).
--  5. The case is open and at the expected version (else STATE_CONFLICT); RL12.
--  6. The action (app.warn_member, app.hide_content, app.restrict_account), then every report it
--     closes: the decision, the reviewer, the reason, one audit report.decided each (no text),
--     and report.closed for each reporter (DEC112 z). A dismissal tells the reported member
--     nothing (DEC112 h).
create function app.decide_report(
  p_id uuid,
  p_decision text,
  p_reason text,
  p_notice_reason text,
  p_expected_version integer
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
  v_now timestamptz := app.app_now();
  v_decision public.report_decision;
  v_reason text;
  v_notice public.report_reason;
  v_case record;
  v_ids uuid[];
  v_action uuid;
  v_report uuid;
  v_status public.report_status;
begin
  -- 2.
  if p_id is null or p_decision is null or p_expected_version is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if p_decision not in ('dismiss', 'warn', 'hide_content', 'suspend_7d', 'suspend_30d', 'ban') then
    perform app.raise_api_error('BAD_REQUEST', 'decision', 'invalid_value');
  end if;
  v_decision := p_decision::public.report_decision;
  v_reason := app.admin_reason(p_reason);

  -- 3.
  select r.reporter_id, r.target_user_id, r.target_type, r.target_id into v_case
    from public.report r where r.id = p_id;
  if not found or not app.report_reviewer_allowed(v_staff, v_case.reporter_id, v_case.target_user_id)
  then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if not app.report_decision_allowed(v_case.target_type, v_decision) then
    perform app.raise_api_error('VALIDATION_FAILED', 'decision', 'not_allowed_for_target');
  end if;
  if v_decision = 'ban' and not app.holds_staff_role(v_staff, true) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  v_notice := app.notice_reason_of(v_case.target_type, v_decision, p_notice_reason);

  -- 4.
  if v_decision in ('warn', 'suspend_7d', 'suspend_30d', 'ban') then
    if v_case.target_user_id is null or exists (
      select 1 from public.profile p where p.id = v_case.target_user_id and p.deleted_at is not null
    ) then
      perform app.raise_api_error('STATE_CONFLICT');
    end if;
    perform 1 from public.account_control c where c.user_id = v_case.target_user_id for update;
  end if;
  -- DEC112 w: a member or a conversation case alone; otherwise every open report on the target
  -- that the caller may review (a report of their own stays open for another reviewer).
  if v_case.target_type in ('user', 'conversation') then
    v_ids := array[p_id];
  else
    select pg_catalog.array_agg(x.id order by x.id) into v_ids
      from (select r.id from public.report r
             where r.target_type = v_case.target_type and r.target_id = v_case.target_id
               and (r.id = p_id
                    or (r.closed_at is null
                        and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)))
             order by r.id
               for update) x;
  end if;
  perform 1 from public.report r where r.id = any (v_ids) order by r.id for update;

  -- 5.
  if not exists (
    select 1 from public.report r
     where r.id = p_id and r.closed_at is null and r.version = p_expected_version
  ) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  perform app.rate_limit_take('RL12:minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_staff::text, 'UTF8')), 60, '1 minute');

  -- 6.
  if v_decision = 'warn' then
    v_action := app.warn_member(v_staff, v_case.target_user_id, v_reason, v_notice, p_id);
  elsif v_decision = 'hide_content' then
    v_action := app.hide_content(v_staff, v_case.target_type::text, v_case.target_id, v_reason,
      v_notice, p_id);
  elsif v_decision in ('suspend_7d', 'suspend_30d') then
    v_action := app.restrict_account(v_staff, v_case.target_user_id, 'suspend',
      case when v_decision = 'suspend_7d' then 7 else 30 end, v_reason, v_notice, p_id);
  elsif v_decision = 'ban' then
    v_action := app.restrict_account(v_staff, v_case.target_user_id, 'ban', null, v_reason,
      v_notice, p_id);
  end if;

  v_status := case when v_decision = 'dismiss' then 'dismissed' else 'actioned' end::public.report_status;
  foreach v_report in array v_ids loop
    update public.report r
       set status = v_status, closed_at = v_now, decision = v_decision,
           decision_reason = v_reason, notice_reason = v_notice, decided_by = v_staff,
           moderation_action_id = v_action, version = r.version + 1, updated_at = v_now
     where r.id = v_report and r.closed_at is null;
    if found then
      perform app.audit('report.decided', 'report', v_report, v_action,
        pg_catalog.jsonb_build_object('decision', v_decision));
      perform app.notify(
        (select r.reporter_id from public.report r where r.id = v_report),
        'report.closed', 'report', v_report, 'report.closed:' || v_report::text);
    end if;
  end loop;
  return v_action;
end;
$$;
comment on function app.decide_report(uuid, text, text, text, integer) is
  'Task 7.3, API086, BR11, BR17, BR36, DEC39, DEC112, DEC113, RL12: decides a case in one transaction.';
revoke all on function app.decide_report(uuid, text, text, text, integer) from public;
grant execute on function app.decide_report(uuid, text, text, text, integer) to souq_web;

-- 6a. The events (DEC112 z and h). report.closed: fixed text, the reports email group (off by
-- default, DEC49, DEC65). The member's notices name the chosen reason and the contact address;
-- a suspension or a ban also sends a required email (the member may not sign in again).
insert into app.notification_event (event_type, email) values
  ('report.closed', 'reports'),
  ('moderation.warned', 'none'),
  ('moderation.content_hidden', 'none'),
  ('moderation.suspended', 'required'),
  ('moderation.banned', 'required');

-- 6b. API078 with what the fixed texts of task 7.3 need: the outcome of a closed report for its
-- reporter (DEC112 z), and the reason, the end and the kind of content of a moderation notice
-- (DEC112 h; its context is the action).
-- Unchanged otherwise (20261210090000_remove_meetups.sql), same grant.
drop function app.my_notifications(timestamptz, uuid, integer);
create function app.my_notifications(p_before_created timestamptz, p_before_id uuid, p_limit integer)
returns table (
  id uuid, event_type text, context_type public.notification_context_type, context_id uuid,
  read_at timestamptz, created_at timestamptz, report_outcome text, notice_reason text,
  notice_target text, restriction_ends_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := app.member_read_actor();
  v_since timestamptz := app.app_now() - interval '90 days';
  v_limit integer := pg_catalog.int4larger(pg_catalog.int4smaller(coalesce(p_limit, 21), 51), 1);
begin
  if (p_before_created is null) <> (p_before_id is null) then
    perform app.raise_api_error('INVALID_CURSOR');
  end if;
  return query
  select n.id, n.event_type, n.context_type, n.context_id, n.read_at, n.created_at,
         app.reporter_outcome(r.status), m.notice_reason::text, m.target_type, m.ends_at
    from public.notification n
    left join public.report r
      on n.event_type = 'report.closed' and n.context_type = 'report'
     and r.id = n.context_id and r.reporter_id = n.recipient_id
    left join public.moderation_log m
      on n.event_type like 'moderation.%' and n.context_type = 'account'
     and m.id = n.context_id and m.target_user_id = n.recipient_id
   where n.recipient_id = v_id
     and n.created_at > v_since
     and (
       p_before_created is null
       or n.created_at < p_before_created
       or (n.created_at = p_before_created and n.id < p_before_id)
     )
   order by n.created_at desc, n.id desc
   limit v_limit;
end;
$$;
comment on function app.my_notifications(timestamptz, uuid, integer) is
  'Task 3.8, API078, FR48, RET07, task 7.3: the session member''s notifications of the last 90 days.';
revoke all on function app.my_notifications(timestamptz, uuid, integer) from public;
grant execute on function app.my_notifications(timestamptz, uuid, integer) to souq_web;

-- 6c. SEC11, BR38: the email the worker may send, with the reason and the end of a moderation
-- notice (DEC112 h). Unchanged otherwise (20261210090000_remove_meetups.sql), same grant.
drop function app.notification_email(uuid);
create function app.notification_email(p_notification_id uuid)
returns table (
  notification_id uuid, event_type text, email_channel text, recipient_email text,
  created_at timestamptz, deletion_deadline timestamptz, notice_reason text,
  restriction_ends_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    n.id,
    n.event_type,
    e.email,
    u.email::text,
    n.created_at,
    case when n.event_type = 'account.deletion_requested'
      then app.deletion_deadline(n.created_at)
    end,
    m.notice_reason::text,
    m.ends_at
    from public.notification n
    join app.notification_event e on e.event_type = n.event_type
    join public.profile p on p.id = n.recipient_id
    join auth.users u on u.id = p.auth_user_id
    join public.account_control c on c.user_id = p.id
    join public.notification_preference f on f.user_id = p.id
    left join public.moderation_log m
      on n.event_type like 'moderation.%' and n.context_type = 'account'
     and m.id = n.context_id and m.target_user_id = n.recipient_id
   where n.id = p_notification_id
     and u.deleted_at is null
     and coalesce(u.email, '') <> ''
     and u.email_confirmed_at is not null
     and (
       e.email = 'required'
       or (
         c.deletion_requested_at is null
         and c.status <> 'banned'
         and not (c.status = 'suspended' and c.suspended_until > app.app_now())
         and case e.email
           when 'offers' then f.offers
           when 'deals' then f.deals
           when 'reports' then f.reports
           when 'reviews' then f.reviews
           else false
         end
       )
     )
$$;
comment on function app.notification_email(uuid) is
  'Task 3.8, SEC11, BR38, DEC96, task 7.3: the email the worker may send now for one notification, or no row.';
revoke all on function app.notification_email(uuid) from public;
grant execute on function app.notification_email(uuid) to souq_worker;
