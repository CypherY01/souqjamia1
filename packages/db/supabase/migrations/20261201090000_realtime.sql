-- Task 5.4 (FR40, FR41, FR49, FR64, NFR05, DEC47, DEC92): realtime updates through Supabase
-- Realtime private channels, replacing API065 (section 5 of the addendum, contracts/realtime.md).
--
-- 1. souq_realtime: the Postgres role of the token API120 issues (DEC92). Realtime switches to it
--    to check a channel join; PostgREST cannot (authenticator is not a member), so the token is
--    good for Realtime only. Its only rights: read realtime.messages through the policy below,
--    and run app.realtime_topic_allowed.
-- 2. The join check: app.realtime_topic_allowed(topic), with the conditions of
--    app.assert_active_member() except the amr check (the token has no amr; API120 refuses a
--    limited session, DEC73), and the session of the token still live in auth.sessions.
-- 3. Events: content-free broadcasts (type, v and ids only, never text, names, amounts or image
--    links) sent with realtime.send in the same transaction as the write. Realtime reads them
--    from the WAL after commit, so a rolled-back write sends nothing (TC40); realtime.send
--    catches its own errors (WarnSendingBroadcastMessage), so a failed broadcast never fails
--    the write (item 0 of plan/task-5.4.md).

-- 1. The role. NOLOGIN: only Realtime (as supabase_admin) switches to it.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'souq_realtime') then
    create role souq_realtime nologin noinherit;
  end if;
end
$$;
alter role souq_realtime with nologin noinherit nocreatedb nocreaterole noreplication nobypassrls;
comment on role souq_realtime is
  'Task 5.4, DEC92: the role of the Realtime token from API120. Reads realtime.messages through '
  'its policy only; no right on any table of public, app or rls.';

grant usage on schema realtime to souq_realtime;
grant select on realtime.messages to souq_realtime;
grant usage on schema app to souq_realtime;

-- 2. The join check (contracts/realtime.md, DEC92). Reads the claims Realtime sets from the token.
--   conversation:{id}  the member is a party, and the other party is not hidden (DEC89);
--                      BR30/DEC92: task 5.7 refuses a blocked pair here.
--   user:{id}          the member's own id.
-- Any other topic, a malformed id, a token without our role, an ended session, a deletion
-- request, a restriction, an unconfirmed email or terms not acknowledged: false.
create function app.realtime_topic_allowed(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb := nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb;
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  -- sub is realtime:{member id}, never the bare id (Supabase Auth would accept that one).
  v_sub text := v_claims ->> 'sub';
  v_session text := v_claims ->> 'session_id';
  v_id uuid;
  v_now timestamptz := app.app_now();
  v_kind text;
  v_target text;
  v_conversation uuid;
begin
  if v_claims is null or v_claims ->> 'role' is distinct from 'souq_realtime'
     or v_sub is null or v_sub !~ ('^realtime:' || pg_catalog.substr(v_uuid, 2))
     or v_session is null or v_session !~ v_uuid
     or p_topic is null then
    return false;
  end if;
  v_id := pg_catalog.substr(v_sub, 10)::uuid;

  v_kind := pg_catalog.split_part(p_topic, ':', 1);
  v_target := pg_catalog.substr(p_topic, pg_catalog.length(v_kind) + 2);
  if v_kind not in ('conversation', 'user') or v_target !~ v_uuid then
    return false;
  end if;

  -- The session of the token is still live (logout and revocation end it, FR49, TC56).
  if not exists (
    select 1
      from auth.sessions s
     where s.id = v_session::uuid
       and s.user_id = v_id
       and (s.not_after is null or s.not_after > v_now)
  ) then
    return false;
  end if;

  -- The account, as app.assert_active_member() (TC67).
  if not exists (
    select 1
      from public.profile p
      join public.account_control c on c.user_id = p.id
      join auth.users u on u.id = p.id
     where p.id = v_id
       and p.auth_user_id = v_id
       and c.deletion_requested_at is null
       and c.status <> 'banned'
       and not (c.status = 'suspended' and c.suspended_until > v_now)
       and u.email_confirmed_at is not null
  ) then
    return false;
  end if;
  if exists (
    select 1
      from pg_catalog.unnest(pg_catalog.enum_range(null::public.policy_type)) as t(policy_type)
     where not exists (
       select 1
         from public.policy_acknowledgment a
        where a.user_id = v_id
          and a.policy_type = t.policy_type
          and a.policy_version = app.current_policy_version(t.policy_type)
     )
  ) then
    return false;
  end if;

  if v_kind = 'user' then
    return v_target::uuid = v_id;
  end if;

  v_conversation := v_target::uuid;
  if not exists (
    select 1
      from public.conversation_member m
     where m.conversation_id = v_conversation
       and m.user_id = v_id
  ) then
    return false;
  end if;
  -- DEC89: a hidden other party ends the conversation's actions, its events too.
  if exists (
    select 1
      from public.conversation_member o
      join public.profile op on op.id = o.user_id
     where o.conversation_id = v_conversation
       and o.user_id <> v_id
       and op.hidden_from_public
  ) then
    return false;
  end if;

  -- BR30/DEC92: task 5.7 refuses the join here when either party blocks the other.

  return true;
end;
$$;
comment on function app.realtime_topic_allowed(text) is
  'Task 5.4, DEC92: whether the Realtime token''s member may join the private channel p_topic.';
revoke all on function app.realtime_topic_allowed(text) from public;
grant execute on function app.realtime_topic_allowed(text) to souq_realtime;

-- Reading is the only right: no INSERT, UPDATE or DELETE policy, so no browser broadcast and no
-- Presence (contracts/realtime.md). Realtime checks it at join and at each new token.
create policy realtime_private_read on realtime.messages
  for select
  to souq_realtime
  using (
    realtime.messages.extension = 'broadcast'
    and (select app.realtime_topic_allowed((select realtime.topic())))
  );

-- 3. The events. One builder, fixed field names: type and v, then the given ids and numbers.
-- realtime.send adds its own id. No grant: only the triggers below call it.
create function app.realtime_notify(p_topic text, p_type text, p_fields jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    pg_catalog.jsonb_build_object('type', p_type, 'v', 1) || coalesce(p_fields, '{}'::jsonb),
    p_type,
    p_topic,
    true
  );
end;
$$;
comment on function app.realtime_notify(text, text, jsonb) is
  'Task 5.4, DEC92: a content-free private broadcast, committed with the write (TC40).';
revoke all on function app.realtime_notify(text, text, jsonb) from public;

-- message.created on the conversation, inbox.changed to both parties (FR40). Triggers read
-- public.conversation, so they run as their owner (no grant).
create function app.message_realtime()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer uuid;
  v_seller uuid;
begin
  select c.buyer_id, c.seller_id into v_buyer, v_seller
    from public.conversation c
   where c.id = new.conversation_id;
  perform app.realtime_notify('conversation:' || new.conversation_id::text, 'message.created',
    pg_catalog.jsonb_build_object('conversation_id', new.conversation_id,
                                  'message_seq', new.message_seq));
  perform app.realtime_notify('user:' || v_buyer::text, 'inbox.changed',
    pg_catalog.jsonb_build_object('conversation_id', new.conversation_id,
                                  'last_seq', new.message_seq));
  perform app.realtime_notify('user:' || v_seller::text, 'inbox.changed',
    pg_catalog.jsonb_build_object('conversation_id', new.conversation_id,
                                  'last_seq', new.message_seq));
  return null;
end;
$$;
comment on function app.message_realtime() is
  'Task 5.4, FR40: message.created and inbox.changed after a new message (content-free).';
revoke all on function app.message_realtime() from public;
create trigger message_realtime
  after insert on public.message
  for each row execute function app.message_realtime();

-- read.changed to the reader's own channel when the cursor moves (FR64: other devices).
create function app.read_cursor_realtime()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.realtime_notify('user:' || new.user_id::text, 'read.changed',
    pg_catalog.jsonb_build_object('conversation_id', new.conversation_id,
                                  'last_read_seq', new.last_read_seq));
  return null;
end;
$$;
comment on function app.read_cursor_realtime() is
  'Task 5.4, FR64: read.changed to the reader when the read cursor moves forward.';
revoke all on function app.read_cursor_realtime() from public;
create trigger conversation_member_read_realtime
  after update of last_read_seq on public.conversation_member
  for each row
  when (new.last_read_seq > old.last_read_seq)
  execute function app.read_cursor_realtime();

-- notifications.changed to the recipient: a new notification, or one read (the header count).
create function app.notification_realtime()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.realtime_notify('user:' || new.recipient_id::text, 'notifications.changed',
    '{}'::jsonb);
  return null;
end;
$$;
comment on function app.notification_realtime() is
  'Task 5.4: notifications.changed to the recipient (API115 gives the count).';
revoke all on function app.notification_realtime() from public;
create trigger notification_realtime
  after insert on public.notification
  for each row execute function app.notification_realtime();
create trigger notification_read_realtime
  after update of read_at on public.notification
  for each row
  when (new.read_at is distinct from old.read_at)
  execute function app.notification_realtime();

-- 4. API120 (DEC92): the token's database side. The member is active (the same checks and lock
-- as every member write) and the session has tokens left: 120 an hour (success quota, DEC70).
-- Returns the session id the token is bound to; the server signs the token.
create function app.realtime_token_grant()
returns table (user_id uuid, session_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_session uuid := (pg_catalog.current_setting('request.jwt.claims', true)::jsonb ->> 'session_id')::uuid;
begin
  perform app.rate_limit_take('DEC92:session_hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_session::text, 'UTF8')), 120, '1 hour');
  return query select v_member, v_session;
end;
$$;
comment on function app.realtime_token_grant() is
  'Task 5.4, API120, DEC92: an active member''s session may have a Realtime token (120 an hour).';
revoke all on function app.realtime_token_grant() from public;
grant execute on function app.realtime_token_grant() to souq_web;
