-- Task 7.1, owner review item 1 (DEC109 d): the owner grant's stored reason is the neutral marker
-- 'owner_bootstrap', never shown: the panel shows «التهيئة الأولى للمالك» from packages/i18n for
-- the owner grant (role owner, no granter: only the bootstrap writes it, CHECK role_grant_granter).
-- The decision reference stays in the audit (role.bootstrap_owner). Existing owner grants with
-- the old English text get the marker: role_grant_guard refuses any change of reason, so each one
-- is deleted and inserted again unchanged but for the reason, under the maintenance setting.

create or replace function app.bootstrap_owner(p_email text)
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
  values (v_user, 'owner', null, app.app_now(), 'owner_bootstrap');
  perform pg_catalog.set_config('app.role_maintenance', '', true);
  perform app.audit('role.bootstrap_owner', 'profile', v_user);
  return v_user;
end;
$$;
comment on function app.bootstrap_owner(text) is
  'Task 7.1, SEC02, DEC109 d: the one-time owner grant (reason marker owner_bootstrap), postgres only.';
revoke all on function app.bootstrap_owner(text) from public;

do $$
declare
  v_old public.role_grant;
begin
  perform pg_catalog.set_config('app.role_maintenance', 'on', true);
  for v_old in
    select * from public.role_grant g
     where g.role = 'owner' and g.reason = 'DEC109 d: one-time owner bootstrap'
     for update
  loop
    delete from public.role_grant g where g.id = v_old.id;
    insert into public.role_grant (id, user_id, role, granted_by, granted_at, revoked_at,
                                   revoked_by, reason, revoke_reason)
    values (v_old.id, v_old.user_id, v_old.role, v_old.granted_by, v_old.granted_at,
            v_old.revoked_at, v_old.revoked_by, 'owner_bootstrap', v_old.revoke_reason);
  end loop;
  perform pg_catalog.set_config('app.role_maintenance', '', true);
end;
$$;
