-- Task 7.4 (plan/task-7.4.md, DEC114): account actions for the owner and the moderator. API087,
-- API088 (FR54, FR77, FR78, FR79, BR11, BR36, DEC39, DEC53, DEC57, DEC112, DEC113, SEC09, RL12,
-- NFR12, TC57, TC67) and the end of a suspension.
--  1. The events (DEC114 t): moderation.unsuspended and moderation.unbanned with a required
--     email, moderation.suspension_ended in-app only.
--  2. Who sees which account (DEC114 a): app.admin_account_visible: the owner role every member,
--     a moderator nobody who holds a role (themselves included). app.has_open_report_on
--     (DEC114 w): a moderator with an open report on the member takes no direct action.
--  3. Reads (DEC77): app.admin_accounts (API087), app.admin_account (the member's page),
--     app.admin_account_reports (DEC114 z), app.admin_account_history (DEC114 s).
--     app.open_admin_account writes account.viewed in the audit at each opening.
--  4. API088 app.act_on_account, over task 7.3's app.warn_member and app.restrict_account, and
--     app.lift_restriction (DEC53, DEC114 g and h).
--  5. app.expire_suspensions for the worker (account.suspension_expire, DEC114 y): the rights came
--     back at the end already (DEC112 b); this makes the state lasting, so the trigger of
--     20261119100000_identity.sql shows the member's profile, listings and requests again.
--  6. app.my_restriction (DEC114 m): the reason the member was told, for /restricted.
-- Privacy: the staff's own reason never goes to the member, a notice, an email, a log or the
-- audit; the email is for the owner role only; no conversation, offer, deal or WhatsApp number.

-- 1.
insert into app.notification_event (event_type, email) values
  ('moderation.unsuspended', 'required'),
  ('moderation.unbanned', 'required'),
  ('moderation.suspension_ended', 'none');

-- The suspensions by their end (account.suspension_expire and the panel's restricted list), and
-- the search by a part of the name with the market's normalization (DEC67).
create index account_control_suspension_ends on public.account_control (suspended_until)
  where status = 'suspended';
create index profile_name_trgm on public.profile
  using gin (app.search_normalize(display_name) extensions.gin_trgm_ops);

-- 2a. DEC114 a. Internal.
create function app.admin_account_visible(p_staff uuid, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.holds_staff_role(p_staff, true) or not app.holds_staff_role(p_member, false)
$$;
revoke all on function app.admin_account_visible(uuid, uuid) from public;

-- 2b. DEC114 w: an open report of the staff member on this member or their content. Internal.
create function app.has_open_report_on(p_staff uuid, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.report r
     where r.reporter_id = p_staff and r.target_user_id = p_member and r.closed_at is null
  )
$$;
revoke all on function app.has_open_report_on(uuid, uuid) from public;

-- 3a. API087 (DEC114 a to c). At most one of p_name (a part of the name, 2 characters at least
-- after normalization), p_member (an id) and p_email (the whole address, the owner role only).
-- With none of them: the accounts suspended or banned now, never every member. p_state keeps one
-- state. Newest member first; the cursor is (joined_at as text, id). No email in the rows.
create function app.admin_accounts(
  p_name text,
  p_member uuid,
  p_email text,
  p_state text,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  user_id uuid,
  display_name text,
  avatar_media_id uuid,
  account_state text,
  suspended_until timestamptz,
  deletion_requested_at timestamptz,
  roles public.app_role[],
  joined_at timestamptz,
  version integer,
  sort_key text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_now timestamptz := app.app_now();
  v_name text := app.search_normalize(p_name);
  v_pattern text;
  v_search boolean := pg_catalog.num_nonnulls(p_name, p_member, p_email) > 0;
  v_after timestamptz;
begin
  if pg_catalog.num_nonnulls(p_name, p_member, p_email) > 1 then
    perform app.raise_api_error('BAD_REQUEST', 'q', 'invalid_value');
  end if;
  if p_state is not null and p_state not in ('active', 'suspended', 'banned') then
    perform app.raise_api_error('BAD_REQUEST', 'status', 'invalid_value');
  end if;
  if p_name is not null and pg_catalog.char_length(v_name) < 2 then
    perform app.raise_api_error('VALIDATION_FAILED', 'q', 'too_short');
  end if;
  if not v_search and p_state = 'active' then
    perform app.raise_api_error('VALIDATION_FAILED', 'q', 'required');
  end if;
  if p_email is not null and not app.holds_staff_role(v_staff, true) then
    perform app.raise_api_error('FORBIDDEN');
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
  -- The typed text is matched as it is: its %, _ and \ are not wildcards.
  v_pattern := '%' || pg_catalog.regexp_replace(v_name, '([\\%_])', '\\\1', 'g') || '%';

  return query
  select p.id, p.display_name, app.public_avatar(p.id), s.state,
         case when s.state = 'suspended' then c.suspended_until end,
         c.deletion_requested_at,
         coalesce((select pg_catalog.array_agg(g.role order by g.role) from public.role_grant g
                    where g.user_id = p.id and g.revoked_at is null), '{}'::public.app_role[]),
         p.joined_at, c.version, p.joined_at::text
    from public.profile p
    join public.account_control c on c.user_id = p.id
    cross join lateral (
      select app.account_state_at(c.status, c.suspended_until, v_now) as state
    ) s
   where p.deleted_at is null
     and app.admin_account_visible(v_staff, p.id)
     and (p_name is null or app.search_normalize(p.display_name) like v_pattern)
     and (p_member is null or p.id = p_member)
     and (p_email is null or exists (
       select 1 from auth.users u
        where u.id = p.auth_user_id
          and pg_catalog.lower(u.email::text) = pg_catalog.lower(pg_catalog.btrim(p_email))))
     and (v_search or (c.status <> 'active' and s.state <> 'active'))
     and (p_state is null or s.state = p_state)
     and (v_after is null or (p.joined_at, p.id) < (v_after, p_after_id))
   order by p.joined_at desc, p.id desc
   limit p_limit;
end;
$$;
comment on function app.admin_accounts(text, uuid, text, text, text, uuid, integer) is
  'Task 7.4, API087, DEC114 a to c: the members a staff member may find; without a search, the restricted ones only.';
revoke all on function app.admin_accounts(text, uuid, text, text, text, uuid, integer) from public;
grant execute on function app.admin_accounts(text, uuid, text, text, text, uuid, integer) to souq_web;

-- 3b. DEC114 d, SEC09: opening a member's page is audited, each time. NOT_FOUND for an unknown id,
-- a deleted account and, for a moderator, anyone who holds a role. Keeps the admin session alive.
create function app.open_admin_account(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
begin
  if p_id is null or not app.admin_account_visible(v_staff, p_id) or not exists (
    select 1 from public.profile p where p.id = p_id and p.deleted_at is null
  ) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  perform app.audit('account.viewed', 'profile', p_id);
end;
$$;
comment on function app.open_admin_account(uuid) is
  'Task 7.4, DEC114 d, SEC09: audits the opening of a member''s page by a staff member who may see it.';
revoke all on function app.open_admin_account(uuid) from public;
grant execute on function app.open_admin_account(uuid) to souq_web;

-- 3c. DEC114 c, d and w: one member, or no row when the staff member may not see them. The email
-- for the owner role only. reporter_blocked: the caller is a moderator with an open report here.
create function app.admin_account(p_id uuid)
returns table (
  user_id uuid,
  display_name text,
  avatar_media_id uuid,
  email text,
  account_state text,
  suspended_until timestamptz,
  deletion_requested_at timestamptz,
  roles public.app_role[],
  joined_at timestamptz,
  version integer,
  public_page boolean,
  active_listings integer,
  active_wanted integer,
  is_self boolean,
  reporter_blocked boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_owner boolean := app.holds_staff_role(v_staff, true);
  v_now timestamptz := app.app_now();
begin
  return query
  select p.id, p.display_name, app.public_avatar(p.id),
         case when v_owner then
           (select u.email::text from auth.users u where u.id = p.auth_user_id) end,
         app.account_state_at(c.status, c.suspended_until, v_now),
         case when app.account_state_at(c.status, c.suspended_until, v_now) = 'suspended'
              then c.suspended_until end,
         c.deletion_requested_at,
         coalesce((select pg_catalog.array_agg(g.role order by g.role) from public.role_grant g
                    where g.user_id = p.id and g.revoked_at is null), '{}'::public.app_role[]),
         p.joined_at, c.version, not p.hidden_from_public,
         (select pg_catalog.count(*)::integer from public.listing l
           where l.seller_id = p.id and l.status = 'active'),
         (select pg_catalog.count(*)::integer from public.wanted_request w
           where w.requester_id = p.id and w.status = 'active' and w.expires_at > v_now),
         p.id = v_staff,
         not v_owner and app.has_open_report_on(v_staff, p.id)
    from public.profile p
    join public.account_control c on c.user_id = p.id
   where p.id = p_id
     and p.deleted_at is null
     and app.admin_account_visible(v_staff, p.id);
end;
$$;
comment on function app.admin_account(uuid) is
  'Task 7.4, DEC114 a, c, d and w: one member for a staff member who may see them, the email for the owner role only.';
revoke all on function app.admin_account(uuid) from public;
grant execute on function app.admin_account(uuid) to souq_web;

-- 3d. DEC114 z: the open cases about the member that the staff member may review, oldest first,
-- with their number.
create function app.admin_account_reports(p_id uuid)
returns table (
  report_id uuid,
  target_type text,
  target_label text,
  reason text,
  status text,
  created_at timestamptz,
  total integer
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
  select r.id, r.target_type::text, r.target_label, r.reason::text, r.status::text, r.created_at,
         (pg_catalog.count(*) over ())::integer
    from public.report r
   where r.target_user_id = p_id
     and r.closed_at is null
     and app.admin_account_visible(v_staff, p_id)
     and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)
   order by r.created_at, r.id
   limit 50;
end;
$$;
comment on function app.admin_account_reports(uuid) is
  'Task 7.4, DEC114 z: the open cases about a member that the staff member may review.';
revoke all on function app.admin_account_reports(uuid) from public;
grant execute on function app.admin_account_reports(uuid) to souq_web;

-- 3e. DEC114 s: the actions on the member and their content, newest first, with their number; the
-- first p_limit, or all of them (null). The case only when the staff member may review it. An
-- action that closed a report of the staff member's own shows neither its reviewer nor the
-- reviewer's reason (TC76: the reporter never learns them).
create function app.admin_account_history(p_id uuid, p_limit integer)
returns table (
  action_id uuid,
  action text,
  target_type text,
  suspend_days integer,
  ends_at timestamptz,
  reversed_at timestamptz,
  notice_reason text,
  reason text,
  actor_name text,
  own_report boolean,
  report_id uuid,
  created_at timestamptz,
  total integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
begin
  if p_limit is not null and p_limit < 1 then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  return query
  select m.id, m.action::text, m.target_type, m.suspend_days::integer, m.ends_at, m.reversed_at,
         m.notice_reason::text,
         case when not own.mine then m.reason end,
         case when not own.mine and ap.deleted_at is null then ap.display_name end,
         own.mine,
         (select r.id from public.report r
           where r.id = m.report_id
             and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)),
         m.created_at,
         (pg_catalog.count(*) over ())::integer
    from public.moderation_log m
    join public.profile ap on ap.id = m.actor_id
    cross join lateral (
      select exists (select 1 from public.report r
                      where r.moderation_action_id = m.id and r.reporter_id = v_staff) as mine
    ) own
   where m.target_user_id = p_id
     and app.admin_account_visible(v_staff, p_id)
   order by m.created_at desc, m.id desc
   limit p_limit;
end;
$$;
comment on function app.admin_account_history(uuid, integer) is
  'Task 7.4, DEC114 s, TC76: the moderation actions on a member and their content, newest first.';
revoke all on function app.admin_account_history(uuid, integer) from public;
grant execute on function app.admin_account_history(uuid, integer) to souq_web;

-- 4a. Lifting a suspension or a ban (internal). The account row FOR UPDATE; STATE_CONFLICT unless
-- that restriction runs now (a suspension past its end is over already, DEC112 b). The account is
-- active again: a ban replaced the suspension before it, so that one does not come back (DEC113,
-- DEC114 h), and nothing DEC39 cancelled does either. The lifted action gets reversed_at.
create function app.lift_restriction(p_actor uuid, p_user uuid, p_action text, p_reason text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_state text;
  v_id uuid;
begin
  if p_action not in ('unsuspend', 'unban') then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  select app.account_state_at(c.status, c.suspended_until, v_now) into v_state
    from public.account_control c where c.user_id = p_user for update;
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_state <> (case when p_action = 'unban' then 'banned' else 'suspended' end) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  update public.account_control c
     set status = 'active', suspended_until = null, version = c.version + 1, updated_at = v_now
   where c.user_id = p_user;
  update public.moderation_log m
     set reversed_at = v_now, version = m.version + 1
   where m.id = (
     select l.id from public.moderation_log l
      where l.target_user_id = p_user
        and l.reversed_at is null
        and l.action::text = case when p_action = 'unban' then 'ban' else 'suspend' end
      order by l.created_at desc, l.id desc
      limit 1
   );

  insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
                                     reason, created_at)
  values (p_actor, p_action::public.moderation_action, 'user', p_user, p_user, p_reason, v_now)
  returning id into v_id;
  perform app.audit(
    case when p_action = 'unban' then 'account.unbanned' else 'account.unsuspended' end,
    'profile', p_user, v_id);
  perform app.notify(p_user,
    case when p_action = 'unban' then 'moderation.unbanned' else 'moderation.unsuspended' end,
    'account', v_id, 'moderation:' || v_id::text);
  return v_id;
end;
$$;
revoke all on function app.lift_restriction(uuid, uuid, text, text) from public;

-- 4b. API088. Order:
--  1. app.staff_actor (the active member with its account lock, the role, the live admin session).
--     The server checked the 5-minute reauthentication window (staff_reauth).
--  2. The input: the action; suspend_days 7 or 30 with suspend only (DEC57).
--  3. Never oneself (SELF_ACTION); the member the caller may see (else NOT_FOUND); a ban and its
--     lifting for the owner role (FORBIDDEN, DEC53, TC57); a moderator with an open report on the
--     member takes no action (FORBIDDEN, DEC114 w); the staff's reason; the notice reason, from a
--     member's reasons, required except for a lifting, which has none (DEC114 e).
--  4. Chapter 07: the member's account row FOR UPDATE; the account not deleted (DEC114 k) and at
--     the expected version (else STATE_CONFLICT); RL12.
--  5. The action. A warning changes nothing in the account (DEC39) but its version, so a second
--     press is a STATE_CONFLICT and never a second warning. No report is closed (DEC114 w).
create function app.act_on_account(
  p_id uuid,
  p_action text,
  p_suspend_days integer,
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
  v_owner boolean := app.holds_staff_role(v_staff, true);
  v_reason text;
  v_notice public.report_reason;
  v_version integer;
  v_action uuid;
begin
  -- 2.
  if p_id is null or p_action is null or p_expected_version is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if p_action not in ('warning', 'suspend', 'unsuspend', 'ban', 'unban') then
    perform app.raise_api_error('BAD_REQUEST', 'action', 'invalid_value');
  end if;
  if p_action = 'suspend' and p_suspend_days is null then
    perform app.raise_api_error('VALIDATION_FAILED', 'suspend_days', 'required');
  end if;
  if p_suspend_days is not null and (p_action <> 'suspend' or p_suspend_days not in (7, 30)) then
    perform app.raise_api_error('BAD_REQUEST', 'suspend_days', 'invalid_value');
  end if;

  -- 3.
  if p_id = v_staff then
    perform app.raise_api_error('SELF_ACTION');
  end if;
  if not app.admin_account_visible(v_staff, p_id)
     or not exists (select 1 from public.profile p where p.id = p_id) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if not v_owner and (p_action in ('ban', 'unban') or app.has_open_report_on(v_staff, p_id)) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  v_reason := app.admin_reason(p_reason);
  v_notice := app.notice_reason_of('user',
    case when p_action in ('unsuspend', 'unban') then 'dismiss' else 'warn' end::public.report_decision,
    p_notice_reason);

  -- 4.
  select c.version into v_version
    from public.account_control c where c.user_id = p_id for update;
  if v_version is distinct from p_expected_version or exists (
    select 1 from public.profile p where p.id = p_id and p.deleted_at is not null
  ) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  perform app.rate_limit_take('RL12:minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_staff::text, 'UTF8')), 60, '1 minute');

  -- 5.
  if p_action = 'warning' then
    v_action := app.warn_member(v_staff, p_id, v_reason, v_notice, null);
    update public.account_control c
       set version = c.version + 1, updated_at = app.app_now()
     where c.user_id = p_id;
    perform app.audit('account.warned', 'profile', p_id, v_action);
  elsif p_action in ('suspend', 'ban') then
    v_action := app.restrict_account(v_staff, p_id, p_action, p_suspend_days, v_reason, v_notice, null);
  else
    v_action := app.lift_restriction(v_staff, p_id, p_action, v_reason);
  end if;
  return v_action;
end;
$$;
comment on function app.act_on_account(uuid, text, integer, text, text, integer) is
  'Task 7.4, API088, BR11, BR36, DEC39, DEC53, DEC57, DEC113, DEC114, RL12: warns, suspends, bans or lifts, in one transaction.';
revoke all on function app.act_on_account(uuid, text, integer, text, text, integer) from public;
grant execute on function app.act_on_account(uuid, text, integer, text, text, integer) to souq_web;

-- 5. DEC114 y: the suspensions whose end has come, one batch. The visibility trigger shows the
-- member again, unless they await deletion (DEC41). A row another transaction holds (an extension,
-- a ban, a lifting) is left for the next run. In-app notice only, once per suspension end.
create function app.expire_suspensions(p_limit integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_row record;
  v_count integer := 0;
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception using errcode = '22023', message = 'p_limit must be 1 to 1000';
  end if;
  for v_row in
    select c.user_id, c.suspended_until
      from public.account_control c
     where c.status = 'suspended' and c.suspended_until <= v_now
     order by c.suspended_until, c.user_id
     limit p_limit
       for update skip locked
  loop
    update public.account_control c
       set status = 'active', suspended_until = null, version = c.version + 1, updated_at = v_now
     where c.user_id = v_row.user_id;
    perform app.audit('account.suspension_ended', 'profile', v_row.user_id);
    perform app.notify(v_row.user_id, 'moderation.suspension_ended', 'account', v_row.user_id,
      'moderation.suspension_ended:' || v_row.user_id::text || ':'
        || pg_catalog.to_char(v_row.suspended_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.expire_suspensions(integer) is
  'Task 7.4, FR78, DEC112 b, DEC114 y: ends the suspensions whose time has come, one batch (account.suspension_expire).';
revoke all on function app.expire_suspensions(integer) from public;
grant execute on function app.expire_suspensions(integer) to souq_worker;

-- 6. DEC114 m: the reason the session's member was told for the restriction that runs now, for
-- /restricted. No staff reason, no reviewer, nothing about a report (BR17). No row for an account
-- that is not restricted; a null reason for a restriction without a recorded action.
create function app.my_restriction()
returns table (notice_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_status public.account_status;
  v_restricted boolean;
begin
  select s.user_id, s.account_status, s.restricted into v_id, v_status, v_restricted
    from app.session_context() s;
  if app.limited_session() then
    perform app.raise_api_error('RECOVERY_SESSION_ONLY');
  end if;
  if not v_restricted then
    return;
  end if;
  return query
  select (
    select m.notice_reason::text from public.moderation_log m
     where m.target_user_id = v_id
       and m.reversed_at is null
       and m.action::text = case when v_status = 'banned' then 'ban' else 'suspend' end
     order by m.created_at desc, m.id desc
     limit 1
  );
end;
$$;
comment on function app.my_restriction() is
  'Task 7.4, DEC114 m, BR17: the reason the session''s member was told for the restriction that runs now.';
revoke all on function app.my_restriction() from public;
grant execute on function app.my_restriction() to souq_web;
