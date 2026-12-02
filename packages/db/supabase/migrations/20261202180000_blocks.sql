-- Task 5.7 (plan/task-5.7.md): blocks between members. FR44, FR63, FR79, BR16, BR30, DEC12,
-- DEC39, DEC92, DEC95, UC16, API062 to API064, TC17, TC45, TC49.
--  1. public.block: one member's private block of another (chapter 06: PRIMARY KEY (blocker_id,
--     blocked_id), CHECK blocker_id <> blocked_id). RLS on, no grant: only the functions below.
--  2. app.pair_blocked(): a block in either direction (BR30).
--  3. The refusal (BR30, DEC12): one trigger on every write that starts new communication, so the
--     check always runs inside the writing function's transaction, after its account rows and its
--     pair lock (chapter 07, FR79): a new conversation, a message with a sender (text, images,
--     offer and meetup cards), an offer or a meetup accepted, a chat image authorized. The other
--     writes stay allowed (UC14): reading, the read cursor, withdrawing or rejecting an offer,
--     cancelling a meetup, and confirming a pre-existing deal (task 6.1).
--  4. app.block_member() (API062) and app.unblock_member() (API063); app.my_blocks() (API064).
--  5. app.cancel_offer_rows() and app.cancel_meetup_rows() again: no notice for a block (DEC95 e).
--  6. app.realtime_topic_allowed() again: no join to a blocked pair's conversation (DEC92).
--  7. app.conversation_detail() again with blocked and blocked_by_me (DEC95 b), and
--     app.contact_blocked() for the listing and wanted pages (DEC95 c).
-- No notification and no audit for a block or its removal (spec chapter 06 and 08, DEC95 e, f).

-- 1. The table.
create table public.block (
  blocker_id uuid not null references public.profile (id),
  blocked_id uuid not null references public.profile (id),
  created_at timestamptz not null default app.app_now(),
  primary key (blocker_id, blocked_id),
  constraint block_not_self check (blocker_id <> blocked_id)
);
alter table public.block enable row level security;
comment on table public.block is
  'Task 5.7, BR16, FR63: a member''s private block of another (RLS on, no grant, DEC77).';
create index block_blocked on public.block (blocked_id);
-- API064's order: newest first, then the blocked id.
create index block_list on public.block (blocker_id, created_at desc, blocked_id desc);

-- 2. BR30: a block in either direction. Internal, no grant.
create function app.pair_blocked(p_a uuid, p_b uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.block b
     where (b.blocker_id = p_a and b.blocked_id = p_b)
        or (b.blocker_id = p_b and b.blocked_id = p_a)
  )
$$;
comment on function app.pair_blocked(uuid, uuid) is
  'Task 5.7, BR30: whether either member blocks the other.';

-- 3. BR30, DEC12: BLOCKED (422, without saying who blocked whom) for a write that starts new
-- communication between a blocked pair. It reads tables, so it is a definer (a deferred or nested
-- write may run it as souq_web); no grant.
create function app.refuse_blocked_pair()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a uuid;
  v_b uuid;
begin
  if tg_table_name = 'conversation' then
    v_a := new.buyer_id;
    v_b := new.seller_id;
  elsif tg_table_name = 'message' then
    v_a := new.sender_id;
    select case when c.buyer_id = new.sender_id then c.seller_id else c.buyer_id end
      into v_b
      from public.conversation c
     where c.id = new.conversation_id;
  elsif tg_table_name = 'offer' then
    v_a := new.buyer_id;
    v_b := new.seller_id;
  elsif tg_table_name = 'meetup' then
    v_a := new.proposer_id;
    v_b := new.recipient_id;
  elsif tg_table_name = 'media_asset' then
    v_a := new.owner_id;
    select case when c.buyer_id = new.owner_id then c.seller_id else c.buyer_id end
      into v_b
      from public.conversation c
     where c.id = new.context_id;
  end if;
  if v_a is not null and v_b is not null and app.pair_blocked(v_a, v_b) then
    perform app.raise_api_error('BLOCKED');
  end if;
  return new;
end;
$$;
comment on function app.refuse_blocked_pair() is
  'Task 5.7, BR30, DEC12: BLOCKED for new communication between a blocked pair.';
revoke all on function app.refuse_blocked_pair() from public;

create trigger conversation_refuse_blocked
  before insert on public.conversation
  for each row execute function app.refuse_blocked_pair();
create trigger message_refuse_blocked
  before insert on public.message
  for each row when (new.sender_id is not null)
  execute function app.refuse_blocked_pair();
create trigger offer_refuse_blocked
  before update of status on public.offer
  for each row when (new.status = 'accepted' and old.status is distinct from 'accepted')
  execute function app.refuse_blocked_pair();
create trigger meetup_refuse_blocked
  before update of status on public.meetup
  for each row when (new.status = 'accepted' and old.status is distinct from 'accepted')
  execute function app.refuse_blocked_pair();
create trigger media_asset_refuse_blocked
  before insert on public.media_asset
  for each row when (new.purpose = 'chat')
  execute function app.refuse_blocked_pair();

-- Internal: a member the caller shares a conversation with (DEC95 a: the only members one may
-- block). No grant.
create function app.shares_conversation(p_member uuid, p_other uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.conversation c
     where (c.buyer_id = p_member and c.seller_id = p_other)
        or (c.buyer_id = p_other and c.seller_id = p_member)
  )
$$;
comment on function app.shares_conversation(uuid, uuid) is
  'Task 5.7, DEC95 a: whether two members have a conversation together.';

-- Internal: context.changed on every conversation of the pair, so open pages read their
-- capabilities again (contracts/realtime.md). No grant.
create function app.pair_context_changed(p_a uuid, p_b uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_conversation uuid;
begin
  for v_conversation in
    select c.id
      from public.conversation c
     where (c.buyer_id = p_a and c.seller_id = p_b) or (c.buyer_id = p_b and c.seller_id = p_a)
     order by c.id
  loop
    perform app.realtime_notify('conversation:' || v_conversation::text, 'context.changed',
      pg_catalog.jsonb_build_object('conversation_id', v_conversation));
  end loop;
end;
$$;
comment on function app.pair_context_changed(uuid, uuid) is
  'Task 5.7: context.changed on each conversation of a member pair.';

-- 4a. API062 (FR44, FR79, BR30, DEC12, DEC39, DEC95, UC16, TC17, TC45, TC49). Order:
--  1. app.assert_active_member(); a null id NOT_FOUND, the caller SELF_ACTION; a member with no
--     conversation with the caller NOT_FOUND, as an unknown id (DEC95 a).
--  2. Chapter 07: both account rows FOR SHARE in id order, then the pair lock (the same key as
--     every write of the pair, so a racing message or acceptance commits before or is refused).
--  3. Already blocked by the caller: nothing changes and nothing is counted.
--  4. DEC95 d: 30 real changes an hour per member (success quota, shared with API063).
--  5. The row; then, in id order, the conversations of the pair FOR UPDATE, their pending offers
--     (cancel_offer_rows) and their proposed and future accepted meetups (cancel_meetup_rows),
--     with the reason blocked and no notice (DEC95 e). A pending deal stays (DEC39).
--  6. context.changed on each conversation of the pair.
create function app.block_member(p_user uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_offers uuid[];
  v_meetups uuid[];
begin
  if p_user is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if p_user = v_member then
    perform app.raise_api_error('SELF_ACTION');
  end if;
  if not app.shares_conversation(v_member, p_user) then
    perform app.raise_api_error('NOT_FOUND');
  end if;

  perform 1
     from public.account_control c
    where c.user_id in (v_member, p_user)
    order by c.user_id
      for share;
  perform app.lock_pair(v_member, p_user);

  if exists (select 1 from public.block b where b.blocker_id = v_member and b.blocked_id = p_user)
  then
    return;
  end if;

  perform app.rate_limit_take('DEC95:hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 30, '1 hour');

  insert into public.block (blocker_id, blocked_id, created_at)
  values (v_member, p_user, app.app_now());

  perform 1
     from public.conversation c
    where (c.buyer_id = v_member and c.seller_id = p_user)
       or (c.buyer_id = p_user and c.seller_id = v_member)
    order by c.id
      for update;
  select pg_catalog.array_agg(o.id order by o.id) into v_offers
    from public.offer o
    join public.conversation c on c.id = o.conversation_id
   where ((c.buyer_id = v_member and c.seller_id = p_user)
       or (c.buyer_id = p_user and c.seller_id = v_member))
     and o.status = 'pending';
  perform app.cancel_offer_rows(v_offers, 'blocked', v_member);
  select pg_catalog.array_agg(m.id order by m.id) into v_meetups
    from public.meetup m
    join public.conversation c on c.id = m.conversation_id
   where ((c.buyer_id = v_member and c.seller_id = p_user)
       or (c.buyer_id = p_user and c.seller_id = v_member))
     and m.status in ('proposed', 'accepted')
     and m.scheduled_at > app.app_now();
  perform app.cancel_meetup_rows(v_meetups, 'blocked', v_member);

  perform app.pair_context_changed(v_member, p_user);
end;
$$;
comment on function app.block_member(uuid) is
  'Task 5.7, API062, FR44, BR30, DEC12, DEC39, DEC95: blocks a member the caller has a conversation with.';
grant execute on function app.block_member(uuid) to souq_web;

-- 4b. API063 (FR63, BR16, TC49): removes the caller's block only; the other party's stays, and
-- nothing cancelled comes back. No block of the caller's (or a null id): nothing changes, not
-- counted. Otherwise under the same locks, DEC95 d's quota, then context.changed.
create function app.unblock_member(p_user uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
begin
  if p_user is null
     or not exists (select 1 from public.block b
                     where b.blocker_id = v_member and b.blocked_id = p_user) then
    return;
  end if;
  perform 1
     from public.account_control c
    where c.user_id in (v_member, p_user)
    order by c.user_id
      for share;
  perform app.lock_pair(v_member, p_user);

  perform app.rate_limit_take('DEC95:hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 30, '1 hour');
  delete from public.block b where b.blocker_id = v_member and b.blocked_id = p_user;
  if found then
    perform app.pair_context_changed(v_member, p_user);
  end if;
end;
$$;
comment on function app.unblock_member(uuid) is
  'Task 5.7, API063, FR63, TC49: removes the caller''s block of a member, nothing else.';
grant execute on function app.unblock_member(uuid) to souq_web;

-- 4c. API064 (FR63): the session member's private block list, newest first (cursor: created_at
-- to the microsecond as text, then the blocked id). A hidden member keeps the name only (DEC89).
create function app.my_blocks(p_after_key text, p_after_id uuid, p_limit integer)
returns table (
  blocked_id uuid,
  display_name text,
  visible boolean,
  college_id uuid,
  college_key text,
  college_label_ar text,
  college_label_en text,
  joined_at timestamptz,
  avatar_media_id uuid,
  blocked_at timestamptz,
  blocked_key text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
  v_after timestamptz;
begin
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
  select b.blocked_id,
         p.display_name,
         v.visible,
         case when v.visible then g.id end,
         case when v.visible then g.key end,
         case when v.visible then g.label_ar end,
         case when v.visible then g.label_en end,
         p.joined_at,
         case when v.visible then app.public_avatar(p.id) end,
         b.created_at,
         b.created_at::text
    from public.block b
    join public.profile p on p.id = b.blocked_id
    left join public.college g on g.id = p.college_id
    cross join lateral (select app.public_profile_visible(p.id) as visible) v
   where b.blocker_id = v_member
     and (v_after is null or (b.created_at, b.blocked_id) < (v_after, p_after_id))
   order by b.created_at desc, b.blocked_id desc
   limit p_limit;
end;
$$;
comment on function app.my_blocks(text, uuid, integer) is
  'Task 5.7, API064, FR63, BR16: the session member''s own block list, newest first.';
grant execute on function app.my_blocks(text, uuid, integer) to souq_web;

-- 5. As in tasks 5.5 and 5.6, except DEC95 e: a cancellation for a block tells no one, so the
-- notice never reveals the block. Internal, no grant.
create or replace function app.cancel_offer_rows(
  p_ids uuid[],
  p_reason public.offer_cancel_reason,
  p_cause uuid
)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_row record;
  v_count integer := 0;
begin
  if p_reason is null then
    raise exception using errcode = '22023', message = 'a cancellation needs its reason';
  end if;
  for v_row in
    select o.id, o.conversation_id, o.buyer_id, o.seller_id, o.expires_at
      from public.offer o
     where o.id = any (coalesce(p_ids, '{}'::uuid[]))
       and o.status = 'pending'
     order by o.id
       for update
  loop
    if v_row.expires_at <= v_now then
      perform app.offer_mark_expired(v_row.id);
      continue;
    end if;
    update public.offer o
       set status = 'cancelled',
           cancel_reason = p_reason,
           responded_at = v_now,
           version = o.version + 1
     where o.id = v_row.id;
    if p_reason <> 'blocked' then
      perform app.notify(
        case when p_cause = v_row.seller_id then v_row.buyer_id else v_row.seller_id end,
        'offer.cancelled', 'conversation', v_row.conversation_id,
        'offer.cancelled:' || v_row.id::text);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.cancel_offer_rows(uuid[], public.offer_cancel_reason, uuid) is
  'Task 5.5 and 5.7, BR41, DEC39, DEC46, DEC95 e: cancels pending offers with a reason; notifies unless blocked.';

create or replace function app.cancel_meetup_rows(
  p_ids uuid[],
  p_reason public.meetup_cancel_reason,
  p_cause uuid
)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_row record;
  v_count integer := 0;
begin
  if p_reason is null then
    raise exception using errcode = '22023', message = 'a cancellation needs its reason';
  end if;
  for v_row in
    select m.id, m.conversation_id, m.proposer_id, m.recipient_id, m.status, m.scheduled_at
      from public.meetup m
     where m.id = any (coalesce(p_ids, '{}'::uuid[]))
       and m.status in ('proposed', 'accepted')
     order by m.id
       for update
  loop
    if v_row.status = 'proposed' and v_row.scheduled_at <= v_now then
      update public.meetup m set status = 'expired', version = m.version + 1 where m.id = v_row.id;
      continue;
    end if;
    if not app.meetup_cancellable(v_row.status, v_row.scheduled_at, v_now) then
      continue;
    end if;
    update public.meetup m
       set status = 'cancelled',
           cancelled_at = v_now,
           cancel_reason = p_reason,
           late_cancel = v_now >= v_row.scheduled_at - interval '1 hour',
           version = m.version + 1
     where m.id = v_row.id;
    if p_reason <> 'blocked' then
      if p_cause is distinct from v_row.proposer_id then
        perform app.notify(v_row.proposer_id, 'meetup.cancelled', 'conversation',
          v_row.conversation_id, 'meetup.cancelled:' || v_row.id::text);
      end if;
      if p_cause is distinct from v_row.recipient_id then
        perform app.notify(v_row.recipient_id, 'meetup.cancelled', 'conversation',
          v_row.conversation_id, 'meetup.cancelled:' || v_row.id::text);
      end if;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.cancel_meetup_rows(uuid[], public.meetup_cancel_reason, uuid) is
  'Task 5.6 and 5.7, DEC39, DEC94 h, DEC95 e: cancels meetups with a reason; notifies unless blocked.';

-- 6. As in task 5.4, with BR30/DEC92: no join to the conversation of a blocked pair (either
-- direction). The user:{id} channel is not affected.
create or replace function app.realtime_topic_allowed(p_topic text)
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

  -- BR30/DEC92 (task 5.7): no join when either party blocks the other.
  if exists (
    select 1
      from public.conversation_member o
     where o.conversation_id = v_conversation
       and o.user_id <> v_id
       and app.pair_blocked(v_id, o.user_id)
  ) then
    return false;
  end if;

  return true;
end;
$$;
comment on function app.realtime_topic_allowed(text) is
  'Task 5.4 and 5.7, DEC92, BR30: whether the Realtime token''s member may join the private channel p_topic.';

-- 7a. API053 as in task 5.6, with DEC95 b: blocked (either direction: every action but reading
-- stops, BR30) and blocked_by_me (the caller's own block: «حظرتَ هذا العضو» and «رفع الحظر»; never
-- true for the blocked member).
drop function app.conversation_detail(uuid);
create function app.conversation_detail(p_id uuid)
returns table (
  conversation_id uuid,
  role text,
  context_type text,
  context_id uuid,
  title text,
  price_minor integer,
  is_negotiable boolean,
  budget_minor integer,
  thumbnail_media_id uuid,
  thumbnail_ready boolean,
  context_status text,
  context_available boolean,
  current_price_minor integer,
  current_is_negotiable boolean,
  current_budget_minor integer,
  other_id uuid,
  other_display_name text,
  other_visible boolean,
  other_college_id uuid,
  other_college_key text,
  other_college_label_ar text,
  other_college_label_en text,
  other_joined_at timestamptz,
  other_avatar_media_id uuid,
  last_seq bigint,
  my_last_read_seq bigint,
  unread_count integer,
  last_activity_at timestamptz,
  has_pending_offer boolean,
  future_meetup_count integer,
  blocked boolean,
  blocked_by_me boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  if p_id is null or not rls.is_conversation_participant(p_id) then
    return;
  end if;
  return query
  select r.conversation_id, r.role, r.context_type, r.context_id, r.title, r.price_minor,
         r.is_negotiable, r.budget_minor, r.thumbnail_media_id, r.thumbnail_ready,
         r.context_status, r.context_available, r.current_price_minor, r.current_is_negotiable,
         r.current_budget_minor, r.other_id, r.other_display_name, r.other_visible,
         r.other_college_id, r.other_college_key, r.other_college_label_ar,
         r.other_college_label_en, r.other_joined_at, r.other_avatar_media_id, r.last_seq,
         r.my_last_read_seq, r.unread_count, r.last_activity_at, r.has_pending_offer,
         r.future_meetup_count,
         app.pair_blocked(v_member, r.other_id),
         exists (select 1 from public.block b
                  where b.blocker_id = v_member and b.blocked_id = r.other_id)
    from app.conversation_rows(v_member, array[p_id]) r;
end;
$$;
comment on function app.conversation_detail(uuid) is
  'Task 5.1 to 5.7, API053, FR28, DEC11, BR33, DEC94, DEC95: one conversation of the session member, or no row.';
grant execute on function app.conversation_detail(uuid) to souq_web;

-- 7b. DEC95 c: whether the listing or wanted page disables «تواصل» for the session member: a
-- block in either direction with the context's owner and no conversation of the caller's on that
-- context (an existing one opens for reading, API051). False for a guest.
create function app.contact_blocked(p_listing uuid, p_wanted uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims text := nullif(pg_catalog.current_setting('request.jwt.claims', true), '');
  v_member uuid;
  v_owner uuid;
begin
  if v_claims is null or pg_catalog.num_nonnulls(p_listing, p_wanted) <> 1 then
    return false;
  end if;
  v_member := app.actor_id();
  if p_listing is not null then
    select l.seller_id into v_owner from public.listing l where l.id = p_listing;
    if exists (select 1 from public.conversation c
                where c.listing_id = p_listing and c.buyer_id = v_member) then
      return false;
    end if;
  else
    select w.requester_id into v_owner from public.wanted_request w where w.id = p_wanted;
    if exists (select 1 from public.conversation c
                where c.wanted_id = p_wanted and c.seller_id = v_member) then
      return false;
    end if;
  end if;
  return v_owner is not null and v_owner <> v_member and app.pair_blocked(v_member, v_owner);
end;
$$;
comment on function app.contact_blocked(uuid, uuid) is
  'Task 5.7, DEC95 c: whether a block stops the session member from starting a conversation on this context.';
grant execute on function app.contact_blocked(uuid, uuid) to souq_web;
