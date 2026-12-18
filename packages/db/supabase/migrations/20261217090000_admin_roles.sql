-- Task 7.1 (plan/task-7.1.md): the admin session, the owner bootstrap and the role grants.
-- FR54, FR77, DEC29, DEC38, DEC109, SEC02, RL12, API100 to API102, TC28, TC57, TC67.
--  1. public.role_grant: the revocation reason, and role_grant_guard (DEC109 e, SEC02): the owner
--     role is inserted by the bootstrap only and never revoked, a grant is never deleted, and a
--     row changes only by its one revocation. The bootstrap, the test cleanup and a manual
--     procedure decided by the owner (ops/runbooks/admin-bootstrap.md) set the transaction
--     setting app.role_maintenance; the app functions never insert or revoke the owner role.
--  2. app.admin_session (DEC38, DEC109 c): one admin session per Supabase Auth session, at most
--     8 hours from its start and 30 minutes from its last admin request. Started by a password
--     entry within the reauthentication window (the server decides from amr, DEC38), ended by
--     time, idleness or a revoked role, with an audit event at the start and at the end.
--  3. app.staff_actor() / app.staff_read_actor(): the staff checks of every admin entry point:
--     the active member, the role, the live admin session. DEC109: no aal2 until admin MFA.
--  4. app.admin_session_touch() for the server (pages and APIs), app.bootstrap_owner() for
--     postgres only (pnpm admin:bootstrap-owner), API100 app.role_grants(), API101
--     app.grant_role(), API102 app.revoke_role(). RL12: 60 admin writes a minute per member.
--  5. The in-app notifications role.granted and role.revoked (DEC109 g), no email.

-- 1. role_grant: the revocation reason and the guard.
alter table public.role_grant add column revoke_reason text;
alter table public.role_grant
  add constraint role_grant_revoke_reason check (
    (revoked_at is null) = (revoke_reason is null)
    and (revoke_reason is null
      or (revoke_reason = app.normalize_text(revoke_reason)
        and char_length(revoke_reason) between 1 and 2000))
  );
alter table public.role_grant
  add constraint role_grant_granter check ((role = 'owner') = (granted_by is null));
create index role_grant_user on public.role_grant (user_id, granted_at desc);

create function app.role_grant_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_maintenance boolean :=
    coalesce(pg_catalog.current_setting('app.role_maintenance', true), '') = 'on';
begin
  if tg_op = 'DELETE' then
    if not v_maintenance then
      raise exception using errcode = 'P0001', message = 'role_grant: a grant is never deleted';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.role = 'owner' and not v_maintenance then
      raise exception using errcode = 'P0001',
        message = 'role_grant: the owner role comes from the bootstrap only (DEC109 d)';
    end if;
    return new;
  end if;
  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.role is distinct from old.role
     or new.granted_by is distinct from old.granted_by
     or new.granted_at is distinct from old.granted_at
     or new.reason is distinct from old.reason
     or old.revoked_at is not null then
    raise exception using errcode = 'P0001', message = 'role_grant: only its one revocation';
  end if;
  if new.role = 'owner' and new.revoked_at is not null and not v_maintenance then
    raise exception using errcode = 'P0001',
      message = 'role_grant: the owner role is never revoked (DEC109 e)';
  end if;
  return new;
end;
$$;
comment on function app.role_grant_guard() is
  'Task 7.1, DEC109 d and e, SEC02: owner role by bootstrap only and never revoked; no delete.';
revoke all on function app.role_grant_guard() from public;
create trigger role_grant_guard
  before insert or update or delete on public.role_grant
  for each row execute function app.role_grant_guard();

-- 2. The admin session.
create table app.admin_session (
  session_id uuid primary key,
  user_id uuid not null references public.profile (id),
  started_at timestamptz not null,
  last_seen_at timestamptz not null,
  ended_at timestamptz,
  end_reason text,
  constraint admin_session_end check (
    (ended_at is null) = (end_reason is null)
    and (end_reason is null or end_reason in ('expired', 'idle', 'role_revoked'))
  )
);
create index admin_session_open on app.admin_session (user_id) where ended_at is null;
alter table app.admin_session enable row level security;
comment on table app.admin_session is
  'Task 7.1, DEC38, DEC109 c: one admin session per auth session, 8 hours, 30 minutes idle.';

create function app.admin_session_max()
returns interval language sql immutable set search_path = '' as $$ select interval '8 hours' $$;
create function app.admin_session_idle()
returns interval language sql immutable set search_path = '' as $$ select interval '30 minutes' $$;

-- The current auth session's id from the verified claims (the server sets them, DEC36).
create function app.claims_session_id()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_session text := pg_catalog.current_setting('request.jwt.claims', true)::jsonb ->> 'session_id';
begin
  if v_session is null
     or v_session !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform app.raise_api_error('UNAUTHENTICATED');
  end if;
  return v_session::uuid;
end;
$$;

-- 3. The staff checks. p_owner_only: the platform_owner levels (DEC29). FORBIDDEN without the
-- role; ADMIN_SESSION_EXPIRED without a live admin session of this auth session.
create function app.staff_role_check(p_member uuid, p_owner_only boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.role_grant g
     where g.user_id = p_member and g.revoked_at is null
       and (not p_owner_only or g.role = 'owner')
  ) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  -- DEC109: admin MFA is deferred to before the public launch. When it is built, the aal2
  -- check of the request claims goes here (and in lib/auth/guards.ts, staffDenial).
end;
$$;
revoke all on function app.staff_role_check(uuid, boolean) from public;

create function app.admin_session_live(p_session uuid, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.admin_session a
     where a.session_id = p_session and a.user_id = p_member and a.ended_at is null
       and a.started_at + app.admin_session_max() > app.app_now()
       and a.last_seen_at + app.admin_session_idle() > app.app_now()
  )
$$;
revoke all on function app.admin_session_live(uuid, uuid) from public;

-- Writes: the active member (with its account lock), the role, the live admin session, which
-- this request keeps alive.
create function app.staff_actor(p_owner_only boolean)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_session uuid := app.claims_session_id();
begin
  perform app.staff_role_check(v_member, p_owner_only);
  if not app.admin_session_live(v_session, v_member) then
    perform app.raise_api_error('ADMIN_SESSION_EXPIRED');
  end if;
  update app.admin_session set last_seen_at = app.app_now() where session_id = v_session;
  return v_member;
end;
$$;
revoke all on function app.staff_actor(boolean) from public;

-- Reads (STABLE): the same checks without the update; the server touched the admin session
-- first in the same transaction (app.admin_session_touch).
create function app.staff_read_actor(p_owner_only boolean)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  perform app.staff_role_check(v_member, p_owner_only);
  if not app.admin_session_live(app.claims_session_id(), v_member) then
    perform app.raise_api_error('ADMIN_SESSION_EXPIRED');
  end if;
  return v_member;
end;
$$;
revoke all on function app.staff_read_actor(boolean) from public;

-- Ends the open admin sessions of a member (internal): a revoked role here, a suspension or a
-- ban with task 7.4.
create function app.end_admin_sessions(p_member uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session uuid;
begin
  for v_session in
    select a.session_id from app.admin_session a
     where a.user_id = p_member and a.ended_at is null
     order by a.session_id
       for update
  loop
    update app.admin_session a
       set ended_at = app.app_now(), end_reason = p_reason
     where a.session_id = v_session;
    perform app.audit('admin.session_ended', 'profile', p_member, null,
      pg_catalog.jsonb_build_object('reason', p_reason));
  end loop;
end;
$$;
revoke all on function app.end_admin_sessions(uuid, text) from public;

-- 4a. Every admin page and API first (DEC38, DEC109 c). Returns the state of this auth
-- session's admin session: 'live' (with its start and end), 'expired' (ended by time or
-- idleness, now or before: a new one needs a new password sign-in, which is a new auth
-- session) or 'none' (never started; p_may_start is the server's reauthentication window).
-- Returns instead of raising, so the end it records is committed.
create function app.admin_session_touch(p_may_start boolean)
returns table (state text, started_at timestamptz, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_member uuid := app.assert_active_member();
  v_session uuid := app.claims_session_id();
  v_now timestamptz := app.app_now();
  v_row app.admin_session%rowtype;
begin
  perform app.staff_role_check(v_member, false);

  select * into v_row from app.admin_session a where a.session_id = v_session for update;
  if found and v_row.user_id <> v_member then
    perform app.raise_api_error('UNAUTHENTICATED');
  end if;
  if found and v_row.ended_at is null then
    if v_row.started_at + app.admin_session_max() <= v_now
       or v_row.last_seen_at + app.admin_session_idle() <= v_now then
      update app.admin_session a
         set ended_at = v_now,
             end_reason = case when v_row.started_at + app.admin_session_max() <= v_now
                               then 'expired' else 'idle' end
       where a.session_id = v_session;
      perform app.audit('admin.session_ended', 'profile', v_member, null,
        pg_catalog.jsonb_build_object('reason',
          case when v_row.started_at + app.admin_session_max() <= v_now
               then 'expired' else 'idle' end));
      return query select 'expired'::text, null::timestamptz, null::timestamptz;
      return;
    end if;
    update app.admin_session a set last_seen_at = v_now where a.session_id = v_session;
    return query select 'live'::text, v_row.started_at,
      least(v_row.started_at + app.admin_session_max(), v_now + app.admin_session_idle());
    return;
  end if;
  if found then
    return query select 'expired'::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  if not coalesce(p_may_start, false) then
    return query select 'none'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  insert into app.admin_session (session_id, user_id, started_at, last_seen_at)
  values (v_session, v_member, v_now, v_now);
  perform app.audit('admin.session_started', 'profile', v_member);
  return query select 'live'::text, v_now,
    least(v_now + app.admin_session_max(), v_now + app.admin_session_idle());
end;
$$;
comment on function app.admin_session_touch(boolean) is
  'Task 7.1, DEC38, DEC109 c: starts or keeps alive the admin session of this auth session.';
grant execute on function app.admin_session_touch(boolean) to souq_web;

-- 4b. The one-time owner bootstrap (SEC02, DEC109 d), for postgres only (no grant): the script
-- pnpm admin:bootstrap-owner. Refused once any owner grant exists, even a revoked one.
create function app.bootstrap_owner(p_email text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('app.bootstrap_owner'));
  if exists (select 1 from public.role_grant g where g.role = 'owner') then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  select u.id into v_user
    from auth.users u
   where pg_catalog.lower(u.email) = pg_catalog.lower(pg_catalog.btrim(p_email));
  if v_user is null or not exists (select 1 from public.profile p where p.id = v_user) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if not exists (
    select 1 from public.account_control c
     where c.user_id = v_user and c.status = 'active' and c.deletion_requested_at is null
  ) then
    perform app.raise_api_error('ACCOUNT_RESTRICTED');
  end if;
  perform pg_catalog.set_config('app.role_maintenance', 'on', true);
  insert into public.role_grant (user_id, role, granted_by, granted_at, reason)
  values (v_user, 'owner', null, app.app_now(), 'DEC109 d: one-time owner bootstrap');
  perform pg_catalog.set_config('app.role_maintenance', '', true);
  perform app.audit('role.bootstrap_owner', 'profile', v_user);
  return v_user;
end;
$$;
comment on function app.bootstrap_owner(text) is
  'Task 7.1, SEC02, DEC109 d: the one-time owner grant, for postgres only.';
revoke all on function app.bootstrap_owner(text) from public;

-- The reason of a role change (AdminReason, 1-2000 after NFC and trim), or VALIDATION_FAILED.
create function app.admin_reason(p_reason text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_reason text := app.normalize_text(p_reason);
begin
  if v_reason is null or char_length(v_reason) = 0 then
    perform app.raise_api_error('VALIDATION_FAILED', 'reason', 'required');
  end if;
  if char_length(v_reason) > 2000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'reason', 'too_long');
  end if;
  return v_reason;
end;
$$;
revoke all on function app.admin_reason(text) from public;

-- 4c. API100 (FR77): the grants and their history, newest first, with the members' names and
-- no email (SEC02). The owner role only.
create function app.role_grants(p_user uuid)
returns table (
  id uuid,
  user_id uuid,
  display_name text,
  role public.app_role,
  granted_by uuid,
  granted_by_name text,
  granted_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_by_name text,
  reason text,
  revoke_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.staff_read_actor(true);
  return query
  select g.id, g.user_id, p.display_name, g.role, g.granted_by, gp.display_name, g.granted_at,
         g.revoked_at, g.revoked_by, rp.display_name, g.reason, g.revoke_reason
    from public.role_grant g
    join public.profile p on p.id = g.user_id
    left join public.profile gp on gp.id = g.granted_by
    left join public.profile rp on rp.id = g.revoked_by
   where p_user is null or g.user_id = p_user
   order by (g.revoked_at is null) desc, g.granted_at desc, g.id desc
   limit 500;
end;
$$;
comment on function app.role_grants(uuid) is
  'Task 7.1, API100, FR77, DEC29: role grants and their history, owner role only, no email.';
grant execute on function app.role_grants(uuid) to souq_web;

-- 4d. API101 (FR77, DEC109 e): the owner grants the moderator role to an active member.
create function app.grant_role(p_user uuid, p_role public.app_role, p_reason text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid := app.staff_actor(true);
  v_reason text := app.admin_reason(p_reason);
  v_id uuid;
begin
  if p_role is distinct from 'moderator' then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  if p_user is null or not exists (select 1 from public.profile p where p.id = p_user) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if p_user = v_owner then
    perform app.raise_api_error('SELF_ACTION');
  end if;
  perform 1 from public.account_control c where c.user_id = p_user for share;
  if not exists (
    select 1 from public.account_control c
     where c.user_id = p_user and c.deletion_requested_at is null
       and (c.status = 'active'
         or (c.status = 'suspended' and c.suspended_until <= app.app_now()))
  ) or exists (select 1 from public.profile p where p.id = p_user and p.deleted_at is not null)
  then
    perform app.raise_api_error('VALIDATION_FAILED', 'user_id', 'not_active');
  end if;

  perform app.rate_limit_take('RL12:minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_owner::text, 'UTF8')), 60, '1 minute');

  insert into public.role_grant (user_id, role, granted_by, granted_at, reason)
  values (p_user, p_role, v_owner, app.app_now(), v_reason)
  returning id into v_id;
  perform app.audit('role.grant', 'profile', p_user, v_id,
    pg_catalog.jsonb_build_object('role', p_role));
  perform app.notify(p_user, 'role.granted', 'account', p_user, 'role.granted:' || v_id);
  return v_id;
end;
$$;
comment on function app.grant_role(uuid, public.app_role, text) is
  'Task 7.1, API101, FR77, DEC29, DEC109 e, RL12: the owner grants the moderator role.';
grant execute on function app.grant_role(uuid, public.app_role, text) to souq_web;

-- 4e. API102 (FR77, TC67): the owner revokes a moderator grant; the member's admin sessions end
-- now, the member stays signed in (DEC109 f).
create function app.revoke_role(p_user uuid, p_role public.app_role, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid := app.staff_actor(true);
  v_reason text := app.admin_reason(p_reason);
  v_id uuid;
begin
  if p_role is distinct from 'moderator' then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  if p_user is null or not exists (select 1 from public.profile p where p.id = p_user) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  select g.id into v_id
    from public.role_grant g
   where g.user_id = p_user and g.role = p_role and g.revoked_at is null
     for update;
  if v_id is null then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  perform app.rate_limit_take('RL12:minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_owner::text, 'UTF8')), 60, '1 minute');

  update public.role_grant g
     set revoked_at = app.app_now(), revoked_by = v_owner, revoke_reason = v_reason
   where g.id = v_id;
  if not exists (select 1 from public.role_grant g
                  where g.user_id = p_user and g.revoked_at is null) then
    perform app.end_admin_sessions(p_user, 'role_revoked');
  end if;
  perform app.audit('role.revoke', 'profile', p_user, v_id,
    pg_catalog.jsonb_build_object('role', p_role));
  perform app.notify(p_user, 'role.revoked', 'account', p_user, 'role.revoked:' || v_id);
end;
$$;
comment on function app.revoke_role(uuid, public.app_role, text) is
  'Task 7.1, API102, FR77, TC67, DEC109 e and f, RL12: the owner revokes a moderator grant.';
grant execute on function app.revoke_role(uuid, public.app_role, text) to souq_web;

-- 5. The notifications (DEC109 g): in-app only, fixed text.
insert into app.notification_event (event_type, email) values
  ('role.granted', 'none'),
  ('role.revoked', 'none');
