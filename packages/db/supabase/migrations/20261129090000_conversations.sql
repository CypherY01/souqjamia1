-- Task 5.1 (plan/task-5.1.md): starting a conversation and the inbox. FR28, FR29, FR30, FR32,
-- FR62, BR29, DEC10, DEC11, DEC89, RL06, API051, API052, API053, TC12, part of TC39.
--  1. public.conversation and public.conversation_member: RLS on, no grant and no policy (DEC77;
--     task 5.4 adds the named-column grants and the policies Realtime needs). One context exactly,
--     two different parties, one conversation per context and pair (partial unique indexes,
--     DEC10). The context and the parties never change after creation (FR28).
--  2. rls.is_conversation_participant(): the one participant rule of the reads now and of the
--     policies of task 5.4.
--  3. app.lock_pair(): the pair lock of chapter 07 (task 5.7's blocks take the same key).
--  4. API051: app.start_conversation().
--  5. Reads for souq_web: app.my_conversations() (API052), app.my_conversation_counts() (its
--     meta) and app.conversation_detail() (API053).
-- Privacy (plan/task-5.1.md): only the two parties read a conversation; a third party and a guest
-- get the same answer as for an unknown id. No staff read exists: the only way is the report
-- evidence of task 7.2 (SEC02, TC57). Nothing here is audited, notified or emailed (BR38), and
-- no message text exists yet (task 5.2).
-- RL06 (DEC89): 20 new conversations per member an hour and 50 a day, success quotas in the
-- creation transaction (DEC70); a conversation that already exists is returned and not counted.
-- RET04 and RET06: nothing cascades; the retention purge (365 days after the last message) is
-- task 8.x.

-- 1a. One conversation (chapter 08 Conversation, BR29, DEC10, DEC11). context_snapshot is the
-- context as it was at creation (DEC11): title and price or budget, and the first image's id if it
-- had public copies then. last_seq is the per-conversation message sequence (task 5.2).
create table public.conversation (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references public.listing (id),
  wanted_id uuid references public.wanted_request (id),
  buyer_id uuid not null references public.profile (id),
  seller_id uuid not null references public.profile (id),
  last_seq bigint not null default 0,
  context_snapshot jsonb not null,
  last_activity_at timestamptz not null default app.app_now(),
  archived_at timestamptz,
  created_at timestamptz not null default app.app_now(),
  version integer not null default 1,
  -- BR29, FR62: exactly one context.
  constraint conversation_one_context check (num_nonnulls(listing_id, wanted_id) = 1),
  -- BR29: two different parties.
  constraint conversation_two_parties check (buyer_id <> seller_id),
  constraint conversation_last_seq check (last_seq >= 0),
  constraint conversation_snapshot_object check (pg_catalog.jsonb_typeof(context_snapshot) = 'object'),
  constraint conversation_version_positive check (version >= 1)
);
alter table public.conversation enable row level security;
comment on table public.conversation is
  'Task 5.1, BR29, DEC10, DEC11: one private conversation on one listing or wanted request (RLS on, no grant, DEC77).';

-- DEC10, FR29: one conversation per context and buyer/seller pair, as constraints (never
-- check-then-insert).
create unique index conversation_listing_pair on public.conversation (listing_id, buyer_id, seller_id)
  where listing_id is not null;
create unique index conversation_wanted_pair on public.conversation (wanted_id, buyer_id, seller_id)
  where wanted_id is not null;
-- API052: each party's inbox, latest activity first, then the id.
create index conversation_buyer_inbox on public.conversation (buyer_id, last_activity_at desc, id desc);
create index conversation_seller_inbox on public.conversation (seller_id, last_activity_at desc, id desc);

-- 1b. A party's own state in a conversation (chapter 08 ConversationMember). last_read_seq is the
-- monotonic read cursor; task 5.2's read function keeps it at most last_seq and never lowers it.
create table public.conversation_member (
  conversation_id uuid not null references public.conversation (id),
  user_id uuid not null references public.profile (id),
  last_read_seq bigint not null default 0,
  joined_at timestamptz not null default app.app_now(),
  primary key (conversation_id, user_id),
  constraint conversation_member_read_seq check (last_read_seq >= 0)
);
alter table public.conversation_member enable row level security;
comment on table public.conversation_member is
  'Task 5.1: the read cursor of one party of a conversation (RLS on, no grant, DEC77).';
create index conversation_member_user on public.conversation_member (user_id);

-- 1c. FR28: the context, the parties, the snapshot and the creation time never change. Reads no
-- table, so it needs no definer rights.
create function app.conversation_fixed_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.listing_id is distinct from old.listing_id
    or new.wanted_id is distinct from old.wanted_id
    or new.buyer_id is distinct from old.buyer_id
    or new.seller_id is distinct from old.seller_id
    or new.context_snapshot is distinct from old.context_snapshot
    or new.created_at is distinct from old.created_at then
    raise exception using errcode = '23514',
      message = 'the context and the parties of a conversation never change (FR28)',
      detail = old.id::text;
  end if;
  return new;
end;
$$;
create trigger conversation_fixed_columns
  before update on public.conversation
  for each row execute function app.conversation_fixed_columns();

-- 1d. BR29: every conversation has exactly two member rows, its buyer and its seller, checked at
-- commit. A deferred trigger runs as the session's role (souq_web) at commit, so it is security
-- definer with no grant (task 3.1).
create function app.check_conversation_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if tg_table_name = 'conversation' then
    v_id := new.id;
  elsif tg_op = 'DELETE' then
    v_id := old.conversation_id;
  else
    v_id := new.conversation_id;
  end if;
  if exists (select 1 from public.conversation c where c.id = v_id)
    and not exists (
      select 1
        from public.conversation c
       where c.id = v_id
         and (select pg_catalog.count(*) from public.conversation_member m where m.conversation_id = c.id) = 2
         and exists (select 1 from public.conversation_member m
                      where m.conversation_id = c.id and m.user_id = c.buyer_id)
         and exists (select 1 from public.conversation_member m
                      where m.conversation_id = c.id and m.user_id = c.seller_id)
    ) then
    raise exception using errcode = '23514',
      message = 'a conversation has exactly its buyer and its seller as members (BR29)',
      detail = v_id::text;
  end if;
  return null;
end;
$$;
create constraint trigger conversation_has_members
  after insert on public.conversation
  deferrable initially deferred
  for each row execute function app.check_conversation_members();
create constraint trigger conversation_member_rows
  after insert or update or delete on public.conversation_member
  deferrable initially deferred
  for each row execute function app.check_conversation_members();

-- 2. The participant rule (TC12): the session's member has a member row in the conversation.
-- SECURITY INVOKER and read only (task 2.2); the app reads call it as their owner, and the
-- policies of task 5.4 will call it as authenticated.
create function rls.is_conversation_participant(p_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
      from public.conversation_member m
     where m.conversation_id = p_id
       and m.user_id = (select auth.uid())
  )
$$;
comment on function rls.is_conversation_participant(uuid) is
  'Task 5.1, TC12: whether the session''s member is a party of the conversation.';
grant execute on function rls.is_conversation_participant(uuid) to authenticated;

-- 3. Chapter 07's pair lock: a transaction-scoped advisory lock on the ordered pair, so the order
-- of the two ids never matters. Task 5.7 (blocks) takes the same key. Internal, no grant.
create function app.lock_pair(p_a uuid, p_b uuid)
returns void
language sql
volatile
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'pair:' || least(p_a, p_b)::text || ':' || greatest(p_a, p_b)::text, 0
    )
  )
$$;
comment on function app.lock_pair(uuid, uuid) is
  'Task 5.1, chapter 07: the transaction lock of a member pair (conversations, blocks).';

-- Internal: whether a conversation is in a member's inbox (DEC89): always once it has a message
-- (task 5.2), and before that only for the party who started it (the buyer of a listing, the
-- seller who answers a wanted request). API053 does not use it: both parties read the
-- conversation itself. No grant.
create function app.conversation_listed_for(
  p_listing uuid,
  p_buyer uuid,
  p_seller uuid,
  p_last_seq bigint,
  p_member uuid
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_last_seq > 0
      or (p_listing is not null and p_buyer = p_member)
      or (p_listing is null and p_seller = p_member)
$$;
comment on function app.conversation_listed_for(uuid, uuid, uuid, bigint, uuid) is
  'Task 5.1, DEC89: whether a conversation is in the member''s inbox (a message, or they started it).';

-- 4. API051 (FR29, FR62, BR29, DEC10, DEC11, DEC89, RL06, TC12). Returns the conversation and
-- whether it is new. Order:
--  1. app.assert_active_member() (it locks the caller's account row FOR SHARE first), then one
--     context exactly (BAD_REQUEST otherwise; the server's strict body refuses it before).
--  2. An existing conversation of the caller in the role the context gives them is returned at
--     once: no other check and nothing counted (FR29, owner item f), even if the context closed or
--     was hidden since.
--  3. The context, read without a lock to find the other party: what the public may not see is
--     NOT_FOUND (hidden, archived, a hidden or deleted owner: app.public_listing_visible,
--     app.public_wanted_visible); the caller's own context is SELF_ACTION. A listing's buyer is
--     the caller; a wanted request's buyer is its requester and its seller the caller.
--  4. Chapter 07's lock order: both account rows FOR SHARE in id order (the caller's is already
--     held: share locks do not wait on each other, and a restriction locks one account row only),
--     then the pair lock, then the context row FOR SHARE. Checked again under the locks: the
--     context still visible (else NOT_FOUND) and active now (DEC87 for a request; else
--     CONTEXT_CLOSED), and the other party not hidden (else NOT_FOUND).
--  5. BR30/DEC12: task 5.7 checks the block here, under the pair lock.
--  6. The row (on conflict: the existing one, found under the pair lock), its two member rows,
--     and only for a new row RL06's success quotas (DEC89).
create function app.start_conversation(p_listing uuid, p_wanted uuid)
returns table (conversation_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_owner uuid;
  v_buyer uuid;
  v_seller uuid;
  v_existing uuid;
  v_id uuid;
  v_snapshot jsonb;
  v_listing_status public.listing_status;
  v_wanted_status public.wanted_status;
  v_wanted_expires timestamptz;
  v_hidden boolean;
  v_key_hash bytea;
begin
  if pg_catalog.num_nonnulls(p_listing, p_wanted) <> 1 then
    perform app.raise_api_error('BAD_REQUEST');
  end if;

  -- 2. FR29: the caller's existing conversation on this context.
  if p_listing is not null then
    select c.id into v_existing
      from public.conversation c
     where c.listing_id = p_listing and c.buyer_id = v_member;
  else
    select c.id into v_existing
      from public.conversation c
     where c.wanted_id = p_wanted and c.seller_id = v_member;
  end if;
  if v_existing is not null then
    return query select v_existing, false;
    return;
  end if;

  -- 3. The other party, from a context the public may see.
  if p_listing is not null then
    if not app.public_listing_visible(p_listing) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
    select l.seller_id into v_owner from public.listing l where l.id = p_listing;
    v_buyer := v_member;
    v_seller := v_owner;
  else
    if not app.public_wanted_visible(p_wanted) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
    select w.requester_id into v_owner from public.wanted_request w where w.id = p_wanted;
    v_buyer := v_owner;
    v_seller := v_member;
  end if;
  if v_owner = v_member then
    perform app.raise_api_error('SELF_ACTION');
  end if;

  -- 4. Chapter 07: account rows in id order, the pair, then the context.
  perform 1
     from public.account_control c
    where c.user_id in (v_buyer, v_seller)
    order by c.user_id
      for share;
  perform app.lock_pair(v_buyer, v_seller);

  if p_listing is not null then
    select l.status into v_listing_status
      from public.listing l
     where l.id = p_listing
       for share;
    if not app.public_listing_visible(p_listing) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
    if v_listing_status <> 'active' then
      perform app.raise_api_error('CONTEXT_CLOSED');
    end if;
  else
    select w.status, w.expires_at into v_wanted_status, v_wanted_expires
      from public.wanted_request w
     where w.id = p_wanted
       for share;
    if not app.public_wanted_visible(p_wanted) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
    if app.wanted_status_at(v_wanted_status, v_wanted_expires, v_now) <> 'active' then
      perform app.raise_api_error('CONTEXT_CLOSED');
    end if;
  end if;
  select p.hidden_from_public or p.deleted_at is not null into v_hidden
    from public.profile p
   where p.id = v_owner;
  if v_hidden then
    perform app.raise_api_error('NOT_FOUND');
  end if;

  -- 5. BR30/DEC12: task 5.7 checks the block here, under the pair lock.

  -- 6. DEC11: the snapshot of the context at creation.
  if p_listing is not null then
    select pg_catalog.jsonb_build_object(
             'title', l.title,
             'price_minor', l.price_minor,
             'is_negotiable', l.is_negotiable,
             'thumbnail_media_id',
             case when (select pg_catalog.count(*)
                          from public.media_derivative d
                         where d.media_id = pi.media_id
                           and d.visibility = 'public'
                           and d.deleted_at is null
                           and d.variant in ('w150', 'w600', 'w1200')) = 3
                  then pi.media_id end)
      into v_snapshot
      from public.listing l
      left join public.listing_image pi on pi.listing_id = l.id and pi.position = 1
     where l.id = p_listing;
  else
    select pg_catalog.jsonb_build_object('title', w.title, 'budget_minor', w.budget_minor)
      into v_snapshot
      from public.wanted_request w
     where w.id = p_wanted;
  end if;

  insert into public.conversation (listing_id, wanted_id, buyer_id, seller_id, context_snapshot,
                                   last_activity_at, created_at)
  values (p_listing, p_wanted, v_buyer, v_seller, v_snapshot, v_now, v_now)
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    -- Created by a transaction that committed before the pair lock was ours.
    select c.id into v_id
      from public.conversation c
     where (p_listing is not null and c.listing_id = p_listing
            and c.buyer_id = v_buyer and c.seller_id = v_seller)
        or (p_wanted is not null and c.wanted_id = p_wanted
            and c.buyer_id = v_buyer and c.seller_id = v_seller);
    return query select v_id, false;
    return;
  end if;

  insert into public.conversation_member (conversation_id, user_id, joined_at)
  values (v_id, v_buyer, v_now), (v_id, v_seller, v_now);

  -- RL06 (DEC89): a new conversation only.
  v_key_hash := pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8'));
  perform app.rate_limit_take('RL06:hour', v_key_hash, 20, '1 hour');
  perform app.rate_limit_take('RL06:day', v_key_hash, 50, '1 day');

  return query select v_id, true;
end;
$$;
comment on function app.start_conversation(uuid, uuid) is
  'Task 5.1, API051, FR29, DEC10, RL06: starts a conversation on a listing or request, or returns the caller''s.';
grant execute on function app.start_conversation(uuid, uuid) to souq_web;

-- 5a. The columns of API052 and API053 for one conversation, as the member sees it. Internal, no
-- grant: the two reads below call it after their member check.
--  - The context (DEC11): the snapshot's title, price or budget and thumbnail; the thumbnail only
--    while its public copies still exist (owner item g); the current status (a request's by
--    app.wanted_status_at, DEC87); available is what the public may see now.
--  - The other party (DEC89): the name always; the college and the avatar only while the public
--    may see the profile (other_visible), so a hidden party has no link, picture or college.
--  - The current price, negotiability and budget for the capabilities (offers use today's
--    values, not the snapshot's).
--  - unread_count: incoming unread messages only (BR31); 0 until task 5.2 adds messages.
create function app.conversation_rows(p_member uuid, p_ids uuid[])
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
  activity_key text
)
language sql
stable
set search_path = ''
as $$
  select c.id,
         case when c.buyer_id = p_member then 'buyer' else 'seller' end,
         case when c.listing_id is not null then 'listing' else 'wanted' end,
         coalesce(c.listing_id, c.wanted_id),
         c.context_snapshot ->> 'title',
         (c.context_snapshot ->> 'price_minor')::integer,
         (c.context_snapshot ->> 'is_negotiable')::boolean,
         (c.context_snapshot ->> 'budget_minor')::integer,
         (c.context_snapshot ->> 'thumbnail_media_id')::uuid,
         coalesce((select pg_catalog.count(*)
                     from public.media_derivative d
                    where d.media_id = (c.context_snapshot ->> 'thumbnail_media_id')::uuid
                      and d.visibility = 'public'
                      and d.deleted_at is null
                      and d.variant in ('w150', 'w600', 'w1200')) = 3, false),
         case when c.listing_id is not null then l.status::text
              else app.wanted_status_at(w.status, w.expires_at, app.app_now())::text end,
         case when c.listing_id is not null then app.public_listing_visible(c.listing_id)
              else app.public_wanted_visible(c.wanted_id) end,
         l.price_minor,
         l.is_negotiable,
         w.budget_minor,
         o.id,
         o.display_name,
         v.visible,
         case when v.visible then g.id end,
         case when v.visible then g.key end,
         case when v.visible then g.label_ar end,
         case when v.visible then g.label_en end,
         o.joined_at,
         case when v.visible then app.public_avatar(o.id) end,
         c.last_seq,
         m.last_read_seq,
         0,
         c.last_activity_at,
         c.last_activity_at::text
    from public.conversation c
    join public.conversation_member m on m.conversation_id = c.id and m.user_id = p_member
    join public.profile o
      on o.id = case when c.buyer_id = p_member then c.seller_id else c.buyer_id end
    left join public.college g on g.id = o.college_id
    left join public.listing l on l.id = c.listing_id
    left join public.wanted_request w on w.id = c.wanted_id
    cross join lateral (select app.public_profile_visible(o.id) as visible) v
   where c.id = any (p_ids)
$$;
comment on function app.conversation_rows(uuid, uuid[]) is
  'Task 5.1, DEC11, DEC89: the summary columns of the member''s conversations.';

-- 5b. API052 (FR30, DEC89): the session member's inbox, latest activity first, then the id. The
-- cursor is the last row's (activity_key, id), activity_key being last_activity_at as text, to the
-- microsecond. A conversation without a message is listed for the party who started it only
-- (DEC89). q (owner item e): every word, after DEC67's normalization, is part of the snapshot's
-- title or the other party's name; never the messages. At most 51 rows (a page and one more).
create function app.my_conversations(
  p_q text,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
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
  unread_count integer,
  last_activity_at timestamptz,
  activity_key text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
  v_after timestamptz;
  v_words text[];
  v_ids uuid[];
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
  if p_q is not null then
    v_words := pg_catalog.array_remove(
      pg_catalog.string_to_array(app.search_normalize(p_q), ' '), '');
    if pg_catalog.cardinality(v_words) = 0 then
      v_words := null;
    end if;
  end if;

  select pg_catalog.array_agg(x.id) into v_ids
    from (
      select c.id
        from public.conversation c
        join public.profile o
          on o.id = case when c.buyer_id = v_member then c.seller_id else c.buyer_id end
       where (c.buyer_id = v_member or c.seller_id = v_member)
         and rls.is_conversation_participant(c.id)
         and app.conversation_listed_for(c.listing_id, c.buyer_id, c.seller_id, c.last_seq, v_member)
         and (p_after_id is null or (c.last_activity_at, c.id) < (v_after, p_after_id))
         and (v_words is null or not exists (
               select 1
                 from pg_catalog.unnest(v_words) as q(word)
                where pg_catalog.strpos(
                        app.search_normalize((c.context_snapshot ->> 'title') || ' ' || o.display_name),
                        q.word) = 0))
       order by c.last_activity_at desc, c.id desc
       limit p_limit
    ) x;

  return query
  select r.conversation_id, r.role, r.context_type, r.context_id, r.title, r.price_minor,
         r.is_negotiable, r.budget_minor, r.thumbnail_media_id, r.thumbnail_ready,
         r.context_status, r.context_available, r.other_id, r.other_display_name,
         r.other_visible, r.other_college_id, r.other_college_key, r.other_college_label_ar,
         r.other_college_label_en, r.other_joined_at, r.other_avatar_media_id, r.last_seq,
         r.unread_count, r.last_activity_at, r.activity_key
    from app.conversation_rows(v_member, coalesce(v_ids, '{}'::uuid[])) r
   order by r.last_activity_at desc, r.conversation_id desc;
end;
$$;
comment on function app.my_conversations(text, text, uuid, integer) is
  'Task 5.1, API052, FR30, DEC89: the session member''s inbox, latest activity first.';
grant execute on function app.my_conversations(text, text, uuid, integer) to souq_web;

-- 5c. API052's meta (FR30): the number of conversations in the member's inbox (DEC89) and,
-- separately, of incoming unread messages (BR31: never the member's own nor system messages).
-- The second is 0 until task 5.2 adds messages.
create function app.my_conversation_counts()
returns table (conversation_count integer, unread_incoming_total integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  return query
  select pg_catalog.count(*)::integer, 0
    from public.conversation c
   where (c.buyer_id = v_member or c.seller_id = v_member)
     and rls.is_conversation_participant(c.id)
     and app.conversation_listed_for(c.listing_id, c.buyer_id, c.seller_id, c.last_seq, v_member);
end;
$$;
comment on function app.my_conversation_counts() is
  'Task 5.1, API052, FR30: the inbox''s conversation count and incoming unread total.';
grant execute on function app.my_conversation_counts() to souq_web;

-- 5d. API053 (FR28, FR32, DEC11, TC12): one conversation for either party, whether or not it is
-- in their inbox yet (DEC89), or no row: a third party, an unknown id and a guest's read are the
-- same 404 (the guest is refused by app.member_read_actor first).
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
  last_activity_at timestamptz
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
         r.my_last_read_seq, r.unread_count, r.last_activity_at
    from app.conversation_rows(v_member, array[p_id]) r;
end;
$$;
comment on function app.conversation_detail(uuid) is
  'Task 5.1, API053, FR28, DEC11: one conversation of the session member, or no row.';
grant execute on function app.conversation_detail(uuid) to souq_web;
