-- Task 6.1 (plan/task-6.1.md, DEC106): simplified deals. FR66, BR30, BR35 (as amended), DEC12,
-- DEC16, DEC33, DEC39, DEC40, DEC56, DEC104, API066 to API070, TC36, TC78 (as amended).
--  1. public.deal: one deal on a listing or a wanted request (exactly one, the conversation's
--     context), bound to its card message (type deal, the seller's) and the conversation's
--     parties. One non-cancelled deal per listing and per request are partial unique indexes
--     (BR35, DEC33). States: pending, completed, cancelled (DEC33).
--  2. app.deal_status_at(): DEC106 g, a pending deal past expires_at (7 days, DEC16) is cancelled
--     with timeout in every read and write; app.expire_deals() (deal.expire, every 15 minutes)
--     makes it lasting and tells both parties.
--  3. app.create_deal() (API066), app.confirm_deal() (API069), app.cancel_deal() (API070):
--     chapter 07's lock order (account rows, the pair, the context, the conversation, the deal).
--     The seller creates and confirms at once; the buyer's confirmation completes the deal: an
--     active listing becomes sold, an active request found (DEC33, DEC40, DEC106 b).
--  4. DEC39: app.cancel_pending_for_account() cancels the account's pending deals too. A block
--     never cancels a deal; it refuses a new one (BR30, DEC12): the explicit check in
--     app.create_deal() and app.refuse_blocked_pair() on the insert. Confirm and cancel stay.
--  5. Reads: app.conversation_deals() (the cards of API054), app.deal_detail() (API068),
--     app.my_deals() (API067), and app.conversation_detail() with the deal columns (API053).
--  6. deal.changed (contracts/realtime.md) and the notifications of DEC106 e.
-- The site takes no payment (FR36, BR12): a deal records an exchange made between the parties.
-- No amount, name or member text goes to notifications, email, events, logs or audit.

-- 1a. The deal. RLS on and no grant (DEC77): the server reads it through app functions.
create table public.deal (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversation (id),
  message_id uuid not null references public.message (id),
  listing_id uuid references public.listing (id),
  wanted_id uuid references public.wanted_request (id),
  seller_id uuid not null references public.profile (id),
  buyer_id uuid not null references public.profile (id),
  status public.deal_status not null default 'pending',
  cancel_reason public.deal_cancel_reason,
  seller_confirmed_at timestamptz not null,
  buyer_confirmed_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default app.app_now(),
  version integer not null default 1,
  -- DEC33: a listing or a request, exactly one (TC78: a request's deal needs no listing).
  constraint deal_one_context check ((listing_id is null) <> (wanted_id is null)),
  constraint deal_parties check (buyer_id <> seller_id),
  -- DEC16: seven days for the confirmations.
  constraint deal_lifetime check (expires_at = created_at + interval '7 days'),
  -- Each state with all of its columns.
  constraint deal_state_columns check (
    case status
      when 'pending' then
        buyer_confirmed_at is null and completed_at is null and cancelled_at is null
        and cancel_reason is null
      when 'completed' then
        buyer_confirmed_at is not null and completed_at is not null and cancelled_at is null
        and cancel_reason is null
      when 'cancelled' then
        completed_at is null and cancelled_at is not null and cancel_reason is not null
    end
  ),
  constraint deal_version check (version >= 1),
  constraint deal_message unique (message_id)
);
alter table public.deal enable row level security;
comment on table public.deal is
  'Task 6.1, FR66, DEC33, DEC106: a deal card of a conversation (RLS on, no grant, DEC77).';

-- BR35, DEC33, TC36: one non-cancelled deal per listing and per request, whatever the timing.
create unique index deal_one_per_listing on public.deal (listing_id)
  where status <> 'cancelled' and listing_id is not null;
create unique index deal_one_per_wanted on public.deal (wanted_id)
  where status <> 'cancelled' and wanted_id is not null;
create index deal_conversation on public.deal (conversation_id, created_at);
create index deal_seller_list on public.deal (seller_id, created_at desc, id desc);
create index deal_buyer_list on public.deal (buyer_id, created_at desc, id desc);
create index deal_pending_expiry on public.deal (expires_at) where status = 'pending';

-- 1b. The binding: the seller's deal card in the same conversation, the parties of that
-- conversation in their roles, and its context. Reads tables, so security definer, no grant.
create function app.deal_binding()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
      from public.message m
      join public.conversation c on c.id = m.conversation_id
     where m.id = new.message_id
       and m.conversation_id = new.conversation_id
       and m.type = 'deal'
       and m.sender_id = new.seller_id
       and c.buyer_id = new.buyer_id
       and c.seller_id = new.seller_id
       and c.listing_id is not distinct from new.listing_id
       and c.wanted_id is not distinct from new.wanted_id
  ) then
    raise exception using
      errcode = '23514',
      message = 'a deal is the seller''s deal message in a conversation of its parties and context',
      constraint = 'deal_binding';
  end if;
  return new;
end;
$$;
comment on function app.deal_binding() is
  'Task 6.1, DEC33: a deal is the seller''s card message in its conversation, parties and context.';
revoke all on function app.deal_binding() from public;
create trigger deal_binding
  before insert on public.deal
  for each row execute function app.deal_binding();

-- 1c. A card keeps its history: only a pending deal changes, once, to completed or cancelled;
-- its conversation, message, context, parties and times of creation never change.
create function app.deal_transition_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.conversation_id, new.message_id, new.listing_id, new.wanted_id,
      new.seller_id, new.buyer_id, new.seller_confirmed_at, new.expires_at, new.created_at)
     is distinct from
     (old.id, old.conversation_id, old.message_id, old.listing_id, old.wanted_id,
      old.seller_id, old.buyer_id, old.seller_confirmed_at, old.expires_at, old.created_at)
     or old.status <> 'pending'
     or new.status = 'pending'
     or new.version <> old.version + 1 then
    raise exception using
      errcode = '23514',
      message = 'a deal changes once, from pending, with its version',
      constraint = 'deal_transition';
  end if;
  return new;
end;
$$;
comment on function app.deal_transition_guard() is
  'Task 6.1: a pending deal moves once to completed or cancelled; its card data never changes.';
create trigger deal_transition_guard
  before update on public.deal
  for each row execute function app.deal_transition_guard();

-- 1d. DEC106 e: the events. Fixed text (BR38), the conversation as their destination; the deals
-- email group (off by default, DEC49, DEC65) for created and completed only.
insert into app.notification_event (event_type, email) values
  ('deal.created', 'deals'),
  ('deal.completed', 'deals'),
  ('deal.cancelled', 'none'),
  ('deal.expired', 'none');

-- 2a. DEC106 g: the state of a deal at a time (as app.offer_status_at, DEC93 a). Internal.
create function app.deal_status_at(
  p_status public.deal_status,
  p_expires_at timestamptz,
  p_now timestamptz
)
returns public.deal_status
language sql
immutable
set search_path = ''
as $$
  select case when p_status = 'pending' and p_expires_at <= p_now
              then 'cancelled'::public.deal_status
              else p_status end
$$;
comment on function app.deal_status_at(public.deal_status, timestamptz, timestamptz) is
  'Task 6.1, DEC106 g: a pending deal past expires_at is cancelled (timeout).';

-- 2b. The cancellation reason at a time: timeout for a past-due pending deal. Internal.
create function app.deal_reason_at(
  p_status public.deal_status,
  p_reason public.deal_cancel_reason,
  p_expires_at timestamptz,
  p_now timestamptz
)
returns public.deal_cancel_reason
language sql
immutable
set search_path = ''
as $$
  select case when p_status = 'pending' and p_expires_at <= p_now
              then 'timeout'::public.deal_cancel_reason
              else p_reason end
$$;
comment on function app.deal_reason_at(public.deal_status, public.deal_cancel_reason, timestamptz, timestamptz) is
  'Task 6.1, DEC106 g: the cancellation reason of a deal at a time (timeout when past due).';

-- 2c. Internal: makes one pending, past-due deal cancelled with timeout, and tells both parties
-- in-app (DEC106 e, g). The dedupe key keeps one notice per deal (DEC71). No grant.
create function app.deal_mark_expired(p_id uuid)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_row record;
begin
  update public.deal d
     set status = 'cancelled',
         cancel_reason = 'timeout',
         cancelled_at = d.expires_at,
         version = d.version + 1
   where d.id = p_id
     and d.status = 'pending'
     and d.expires_at <= app.app_now()
  returning d.id, d.conversation_id, d.buyer_id, d.seller_id into v_row;
  if not found then
    return false;
  end if;
  perform app.notify(v_row.buyer_id, 'deal.expired', 'conversation', v_row.conversation_id,
    'deal.expired:' || v_row.id::text);
  perform app.notify(v_row.seller_id, 'deal.expired', 'conversation', v_row.conversation_id,
    'deal.expired:' || v_row.id::text);
  return true;
end;
$$;
comment on function app.deal_mark_expired(uuid) is
  'Task 6.1, DEC106 g: writes the timeout of a past-due pending deal and notifies both parties.';

-- 2d. deal.expire (DEC71, DEC106 g): one batch of past-due pending deals, oldest end first.
create function app.expire_deals(p_limit integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception using errcode = '22023', message = 'p_limit must be 1 to 1000';
  end if;
  for v_id in
    select d.id
      from public.deal d
     where d.status = 'pending' and d.expires_at <= app.app_now()
     order by d.expires_at, d.id
     limit p_limit
       for update skip locked
  loop
    if app.deal_mark_expired(v_id) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;
comment on function app.expire_deals(integer) is
  'Task 6.1, DEC106 g: cancels one batch of past-due pending deals with timeout (deal.expire).';
grant execute on function app.expire_deals(integer) to souq_worker;

-- 3. Internal (DEC39, DEC56): cancels the given deals that are still pending, locked in id order
-- (after the account rows the caller holds), with the reason. A past-due one is written as a
-- timeout instead. The party who did not cause it is notified (DEC106 e). No grant.
create function app.cancel_deal_rows(
  p_ids uuid[],
  p_reason public.deal_cancel_reason,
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
  if p_reason is null or p_reason = 'timeout' then
    raise exception using errcode = '22023', message = 'a cancellation needs a reason other than timeout';
  end if;
  for v_row in
    select d.id, d.conversation_id, d.buyer_id, d.seller_id, d.expires_at
      from public.deal d
     where d.id = any (coalesce(p_ids, '{}'::uuid[]))
       and d.status = 'pending'
     order by d.id
       for update
  loop
    if v_row.expires_at <= v_now then
      perform app.deal_mark_expired(v_row.id);
      continue;
    end if;
    update public.deal d
       set status = 'cancelled',
           cancel_reason = p_reason,
           cancelled_at = v_now,
           version = d.version + 1
     where d.id = v_row.id;
    perform app.notify(
      case when p_cause = v_row.seller_id then v_row.buyer_id else v_row.seller_id end,
      'deal.cancelled', 'conversation', v_row.conversation_id,
      'deal.cancelled:' || v_row.id::text);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.cancel_deal_rows(uuid[], public.deal_cancel_reason, uuid) is
  'Task 6.1, DEC39, DEC56: cancels pending deals with a reason and notifies the other party.';

-- 3a. DEC39: a deletion request, a suspension and a ban cancel the account's pending offers and
-- deals, as buyer or seller, with account_restricted (the caller holds the account row FOR
-- UPDATE, first in chapter 07's order). From 20261210090000_remove_meetups.sql. Internal.
create or replace function app.cancel_pending_for_account(p_user_id uuid, p_reason text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_deals uuid[];
  v_count integer := 0;
begin
  if p_user_id is null or p_reason is distinct from 'account_restricted' then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  select pg_catalog.array_agg(o.id) into v_ids
    from public.offer o
   where o.status = 'pending'
     and (o.buyer_id = p_user_id or o.seller_id = p_user_id);
  if v_ids is not null then
    v_count := v_count + app.cancel_offer_rows(v_ids, 'account_restricted', p_user_id);
  end if;
  select pg_catalog.array_agg(d.id) into v_deals
    from public.deal d
   where d.status = 'pending'
     and (d.buyer_id = p_user_id or d.seller_id = p_user_id);
  if v_deals is not null then
    v_count := v_count + app.cancel_deal_rows(v_deals, 'account_restricted', p_user_id);
  end if;
  return v_count;
end;
$$;
comment on function app.cancel_pending_for_account(uuid, text) is
  'DEC39, DEC96, DEC106: cancels the pending offers (task 5.5) and deals (task 6.1) of an account.';

-- 3b. BR30, DEC12: the block trigger, with the new deal (a new deal between a blocked pair is
-- refused; the confirmation and the cancellation of an existing one stay, DEC39).
create or replace function app.refuse_blocked_pair()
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
  elsif tg_table_name in ('offer', 'deal') then
    v_a := new.buyer_id;
    v_b := new.seller_id;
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
  'Task 5.7, 6.1, BR30, DEC12: BLOCKED for new communication or a new deal between a blocked pair.';
create trigger deal_refuse_blocked
  before insert on public.deal
  for each row execute function app.refuse_blocked_pair();

-- 3c. deal.changed on the conversation at creation and at each change of state, with the
-- contract's fields only.
create function app.deal_realtime()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.realtime_notify('conversation:' || new.conversation_id::text, 'deal.changed',
    pg_catalog.jsonb_build_object('conversation_id', new.conversation_id,
                                  'deal_id', new.id,
                                  'status', new.status,
                                  'version', new.version));
  return null;
end;
$$;
comment on function app.deal_realtime() is
  'Task 6.1: deal.changed (content-free) when a deal is created or changes state.';
revoke all on function app.deal_realtime() from public;
create trigger deal_realtime
  after insert or update of status on public.deal
  for each row execute function app.deal_realtime();

-- 4a. DEC106 a, DEC40: whether a context takes a new deal now. A listing active, or sold less
-- than 30 days ago (not archived), visible; a request active, or closed or found less than 30
-- days after its first closure (an expiry is its first closure, DEC87), visible. Internal.
create function app.deal_context_open(p_listing uuid, p_wanted uuid, p_now timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case
           when p_listing is not null then exists (
             select 1
               from public.listing l
              where l.id = p_listing
                and app.public_listing_visible(l.id)
                and (l.status = 'active'
                     or (l.status = 'sold' and l.sold_at > p_now - interval '30 days')))
           else exists (
             select 1
               from public.wanted_request w
              where w.id = p_wanted
                and app.public_wanted_visible(w.id)
                and (app.wanted_status_at(w.status, w.expires_at, p_now) = 'active'
                     or coalesce(w.first_closed_at, w.expires_at) > p_now - interval '30 days'))
         end
$$;
comment on function app.deal_context_open(uuid, uuid, timestamptz) is
  'Task 6.1, DEC40, DEC106 a: whether a listing or request takes a new deal now.';

-- 4b. BR35, DEC106 f: whether a context has a deal that is not cancelled now (from any of its
-- conversations). Internal.
create function app.deal_on_context(p_listing uuid, p_wanted uuid, p_now timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.deal d
     where (d.listing_id = p_listing or d.wanted_id = p_wanted)
       and app.deal_status_at(d.status, d.expires_at, p_now) <> 'cancelled'
  )
$$;
comment on function app.deal_on_context(uuid, uuid, timestamptz) is
  'Task 6.1, BR35, DEC106 f: whether a listing or request has a deal that is not cancelled now.';

-- 5a. API066 (FR66, BR30, BR35, DEC12, DEC16, DEC33, DEC40, DEC106 a, c, f, TC36, TC78). Order:
--  1. app.assert_active_member(), the Idempotency-Key's saved result (a retry returns the deal).
--  2. The conversation of a party (else NOT_FOUND).
--  3. Chapter 07: both account rows FOR SHARE in id order, the pair, the context FOR UPDATE (two
--     creations on one listing from two conversations wait for each other), the conversation
--     FOR UPDATE (it allocates message_seq).
--  4. The seller only (FORBIDDEN); the buyer not hidden (FORBIDDEN, DEC90); no block in either
--     direction (BLOCKED, BR30; the trigger is the guarantee).
--  5. DEC106 a, DEC40: the context takes a deal now, else CONTEXT_CLOSED.
--  6. BR35: a past-due pending deal on the context is written as a timeout first; a deal left
--     that is not cancelled is STATE_CONFLICT (the partial unique indexes are the guarantee).
--  7. DEC106 c: 10 new deals per seller and hour (success quota).
--  8. The card (type deal, no text, the key as its client_message_id), the deal with the
--     seller's confirmation, and the buyer's notification.
create function app.create_deal(p_conversation uuid, p_key uuid)
returns table (deal_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_route constant text := 'POST /api/deals';
  v_prior jsonb;
  v_conv record;
  v_stale uuid;
  v_seq bigint;
  v_message uuid;
  v_id uuid;
begin
  if p_conversation is null or p_key is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  v_prior := app.idempotency_claim(v_route, p_key,
    pg_catalog.jsonb_build_object('conversation_id', p_conversation));
  if v_prior is not null then
    return query select (v_prior ->> 'deal_id')::uuid, false;
    return;
  end if;

  select c.id, c.buyer_id, c.seller_id, c.listing_id, c.wanted_id into v_conv
    from public.conversation c
   where c.id = p_conversation
     and rls.is_conversation_participant(c.id);
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;

  -- 3. Chapter 07.
  perform 1
     from public.account_control a
    where a.user_id in (v_conv.buyer_id, v_conv.seller_id)
    order by a.user_id
      for share;
  perform app.lock_pair(v_conv.buyer_id, v_conv.seller_id);
  if v_conv.listing_id is not null then
    perform 1 from public.listing l where l.id = v_conv.listing_id for update;
  else
    perform 1 from public.wanted_request w where w.id = v_conv.wanted_id for update;
  end if;
  perform 1 from public.conversation c where c.id = p_conversation for update;

  -- 4. FR66, DEC90, BR30.
  if v_member <> v_conv.seller_id then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  if not app.public_profile_visible(v_conv.buyer_id) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  if app.pair_blocked(v_conv.buyer_id, v_conv.seller_id) then
    perform app.raise_api_error('BLOCKED');
  end if;

  -- 5. DEC106 a, DEC40.
  if not app.deal_context_open(v_conv.listing_id, v_conv.wanted_id, v_now) then
    perform app.raise_api_error('CONTEXT_CLOSED');
  end if;

  -- 6. BR35, DEC106 f.
  for v_stale in
    select d.id
      from public.deal d
     where (d.listing_id = v_conv.listing_id or d.wanted_id = v_conv.wanted_id)
       and d.status = 'pending'
       and d.expires_at <= v_now
     order by d.id
       for update
  loop
    perform app.deal_mark_expired(v_stale);
  end loop;
  if app.deal_on_context(v_conv.listing_id, v_conv.wanted_id, v_now) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  -- 7. DEC106 c.
  perform app.rate_limit_take('DEC106:hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 10, '1 hour');

  -- 8. DEC13: the card's number under the conversation's lock.
  update public.conversation c
     set last_seq = c.last_seq + 1,
         last_activity_at = v_now,
         version = c.version + 1
   where c.id = p_conversation
  returning c.last_seq into v_seq;

  insert into public.message (conversation_id, message_seq, sender_id, type, body,
                              client_message_id, created_at)
  values (p_conversation, v_seq, v_member, 'deal', null, p_key, v_now)
  returning id into v_message;

  insert into public.deal (conversation_id, message_id, listing_id, wanted_id, seller_id,
                           buyer_id, seller_confirmed_at, expires_at, created_at)
  values (p_conversation, v_message, v_conv.listing_id, v_conv.wanted_id, v_conv.seller_id,
          v_conv.buyer_id, v_now, v_now + interval '7 days', v_now)
  returning id into v_id;

  perform app.notify(v_conv.buyer_id, 'deal.created', 'conversation', p_conversation,
    'deal.created:' || v_id::text);

  perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object('deal_id', v_id));
  return query select v_id, true;
end;
$$;
comment on function app.create_deal(uuid, uuid) is
  'Task 6.1, API066, FR66, BR35, DEC33, DEC40, DEC106: the seller''s deal on the conversation''s context, confirmed by the seller.';
grant execute on function app.create_deal(uuid, uuid) to souq_web;

-- 5b. API069 (FR66, DEC12, DEC16, DEC33, DEC40, DEC106 b, TC36). The buyer confirms (the seller
-- confirmed at creation). Order: the deal of a party (NOT_FOUND), the buyer only (FORBIDDEN);
-- chapter 07's locks; the expected version and pending (STATE_CONFLICT), not past its end
-- (DEADLINE_PASSED, even when the worker is late, and nothing changes); the seller not hidden
-- (FORBIDDEN). A block does not stop it (DEC12, DEC39). Completion: an active listing becomes
-- sold, an active request found; a sold, archived, closed or found context does not change
-- (DEC106 b). The listing's and request's triggers then cancel their pending offers.
create function app.confirm_deal(p_deal uuid, p_expected_version integer)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_row record;
  v_deal record;
begin
  if p_deal is null or p_expected_version is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  select d.id, d.conversation_id, d.buyer_id, d.seller_id, d.listing_id, d.wanted_id into v_row
    from public.deal d
   where d.id = p_deal
     and rls.is_conversation_participant(d.conversation_id);
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_member <> v_row.buyer_id then
    perform app.raise_api_error('FORBIDDEN');
  end if;

  perform 1
     from public.account_control a
    where a.user_id in (v_row.buyer_id, v_row.seller_id)
    order by a.user_id
      for share;
  perform app.lock_pair(v_row.buyer_id, v_row.seller_id);
  if v_row.listing_id is not null then
    perform 1 from public.listing l where l.id = v_row.listing_id for update;
  else
    perform 1 from public.wanted_request w where w.id = v_row.wanted_id for update;
  end if;
  perform 1 from public.conversation c where c.id = v_row.conversation_id for share;
  select d.status, d.version, d.expires_at into v_deal
    from public.deal d where d.id = p_deal for update;
  if v_deal.version <> p_expected_version or v_deal.status <> 'pending' then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  if v_deal.expires_at <= v_now then
    perform app.raise_api_error('DEADLINE_PASSED');
  end if;
  if not app.public_profile_visible(v_row.seller_id) then
    perform app.raise_api_error('FORBIDDEN');
  end if;

  update public.deal d
     set status = 'completed',
         buyer_confirmed_at = v_now,
         completed_at = v_now,
         version = d.version + 1
   where d.id = p_deal;

  if v_row.listing_id is not null then
    update public.listing l
       set status = 'sold', sold_at = v_now, version = l.version + 1, updated_at = v_now
     where l.id = v_row.listing_id and l.status = 'active';
  else
    update public.wanted_request w
       set status = 'found',
           closed_at = v_now,
           first_closed_at = coalesce(w.first_closed_at, v_now),
           version = w.version + 1,
           updated_at = v_now
     where w.id = v_row.wanted_id
       and w.status = 'active'
       and w.expires_at > v_now;
  end if;

  perform app.notify(v_row.seller_id, 'deal.completed', 'conversation', v_row.conversation_id,
    'deal.completed:' || p_deal::text);
  return p_deal;
end;
$$;
comment on function app.confirm_deal(uuid, integer) is
  'Task 6.1, API069, FR66, DEC33, DEC40, DEC106: the buyer''s confirmation completes a pending deal.';
grant execute on function app.confirm_deal(uuid, integer) to souq_web;

-- 5c. API070 (FR66, DEC33, DEC56). Either party cancels a pending deal; the reason comes from the
-- caller, never the body. A block does not stop it. A past-due or already final deal, or another
-- version, is STATE_CONFLICT. A sold context stays sold.
create function app.cancel_deal(p_deal uuid, p_expected_version integer)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_row record;
  v_deal record;
begin
  if p_deal is null or p_expected_version is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  select d.id, d.conversation_id, d.buyer_id, d.seller_id, d.listing_id, d.wanted_id into v_row
    from public.deal d
   where d.id = p_deal
     and rls.is_conversation_participant(d.conversation_id);
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;

  perform 1
     from public.account_control a
    where a.user_id in (v_row.buyer_id, v_row.seller_id)
    order by a.user_id
      for share;
  perform app.lock_pair(v_row.buyer_id, v_row.seller_id);
  if v_row.listing_id is not null then
    perform 1 from public.listing l where l.id = v_row.listing_id for share;
  else
    perform 1 from public.wanted_request w where w.id = v_row.wanted_id for share;
  end if;
  perform 1 from public.conversation c where c.id = v_row.conversation_id for share;
  select d.status, d.version, d.expires_at into v_deal
    from public.deal d where d.id = p_deal for update;
  if v_deal.version <> p_expected_version or v_deal.status <> 'pending'
     or v_deal.expires_at <= v_now then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  perform app.cancel_deal_rows(array[p_deal],
    case when v_member = v_row.seller_id then 'by_seller' else 'by_buyer' end::public.deal_cancel_reason,
    v_member);
  return p_deal;
end;
$$;
comment on function app.cancel_deal(uuid, integer) is
  'Task 6.1, API070, FR66, DEC33, DEC56: either party cancels a pending deal; the server sets the reason.';
grant execute on function app.cancel_deal(uuid, integer) to souq_web;

-- 6a. The cards of API054: the deals of the given messages of a conversation the reader is a party
-- of (no row for anyone else), with the state of now (DEC106 g).
create function app.conversation_deals(p_conversation uuid, p_message_ids uuid[])
returns table (
  deal_id uuid,
  conversation_id uuid,
  message_id uuid,
  seller_id uuid,
  buyer_id uuid,
  status text,
  cancel_reason text,
  seller_confirmed_at timestamptz,
  buyer_confirmed_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz,
  version integer,
  other_visible boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
  v_now timestamptz := app.app_now();
begin
  if v_member is null
    or p_conversation is null
    or not rls.is_conversation_participant(p_conversation) then
    return;
  end if;
  return query
  select d.id, d.conversation_id, d.message_id, d.seller_id, d.buyer_id,
         app.deal_status_at(d.status, d.expires_at, v_now)::text,
         app.deal_reason_at(d.status, d.cancel_reason, d.expires_at, v_now)::text,
         d.seller_confirmed_at, d.buyer_confirmed_at, d.completed_at,
         case when d.status = 'pending' and d.expires_at <= v_now then d.expires_at
              else d.cancelled_at end,
         d.expires_at, d.created_at, d.version,
         app.public_profile_visible(case when d.seller_id = v_member then d.buyer_id
                                         else d.seller_id end)
    from public.deal d
   where d.conversation_id = p_conversation
     and d.message_id = any (coalesce(p_message_ids, '{}'::uuid[]))
   order by d.created_at, d.id;
end;
$$;
comment on function app.conversation_deals(uuid, uuid[]) is
  'Task 6.1, API054, FR66: the deal cards of a conversation''s messages, for its parties only.';
grant execute on function app.conversation_deals(uuid, uuid[]) to souq_web;

-- 6b. API068 and API067 (FR66): the member's deals with their conversation's context and other
-- party (DEC89: a hidden party keeps the name only), newest first, the state of now, a status
-- filter on the state of now. One deal (p_deal) or a page (cursor: created_at as text, id).
create function app.member_deal_rows(
  p_member uuid,
  p_deal uuid,
  p_status text,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  deal_id uuid, conversation_id uuid, message_id uuid, seller_id uuid, buyer_id uuid,
  status text, cancel_reason text, seller_confirmed_at timestamptz,
  buyer_confirmed_at timestamptz, completed_at timestamptz, cancelled_at timestamptz,
  expires_at timestamptz, created_at timestamptz, version integer, created_key text,
  role text, context_type text, context_id uuid, title text, price_minor integer,
  is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid, thumbnail_ready boolean,
  context_status text, context_available boolean, other_id uuid, other_display_name text,
  other_visible boolean, other_college_id uuid, other_college_key text,
  other_college_label_ar text, other_college_label_en text, other_joined_at timestamptz,
  other_avatar_media_id uuid
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_after timestamptz;
  v_status public.deal_status;
begin
  if p_status is not null then
    if p_status not in ('pending', 'completed', 'cancelled') then
      perform app.raise_api_error('BAD_REQUEST', 'status', 'invalid_value');
    end if;
    v_status := p_status::public.deal_status;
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
  with picked as (
    select d.id, d.conversation_id, d.message_id, d.seller_id, d.buyer_id, d.status,
           d.cancel_reason, d.seller_confirmed_at, d.buyer_confirmed_at, d.completed_at,
           d.cancelled_at, d.expires_at, d.created_at, d.version
      from public.deal d
     where (d.buyer_id = p_member or d.seller_id = p_member)
       and (p_deal is null or d.id = p_deal)
       and (v_status is null or app.deal_status_at(d.status, d.expires_at, v_now) = v_status)
       and (p_after_id is null or (d.created_at, d.id) < (v_after, p_after_id))
     order by d.created_at desc, d.id desc
     limit p_limit
  )
  select p.id, p.conversation_id, p.message_id, p.seller_id, p.buyer_id,
         app.deal_status_at(p.status, p.expires_at, v_now)::text,
         app.deal_reason_at(p.status, p.cancel_reason, p.expires_at, v_now)::text,
         p.seller_confirmed_at, p.buyer_confirmed_at, p.completed_at,
         case when p.status = 'pending' and p.expires_at <= v_now then p.expires_at
              else p.cancelled_at end,
         p.expires_at, p.created_at, p.version, p.created_at::text,
         r.role, r.context_type, r.context_id, r.title, r.price_minor, r.is_negotiable,
         r.budget_minor, r.thumbnail_media_id, r.thumbnail_ready, r.context_status,
         r.context_available, r.other_id, r.other_display_name, r.other_visible,
         r.other_college_id, r.other_college_key, r.other_college_label_ar,
         r.other_college_label_en, r.other_joined_at, r.other_avatar_media_id
    from picked p
    join app.conversation_rows(
           p_member, (select pg_catalog.array_agg(distinct x.conversation_id) from picked x)) r
      on r.conversation_id = p.conversation_id
   order by p.created_at desc, p.id desc;
end;
$$;
comment on function app.member_deal_rows(uuid, uuid, text, text, uuid, integer) is
  'Task 6.1, API067, API068: a member''s deals with context and other party (internal, no grant).';

-- 6c. API068: one deal of the session member, or no row (a third party: NOT_FOUND).
create function app.deal_detail(p_deal uuid)
returns table (
  deal_id uuid, conversation_id uuid, message_id uuid, seller_id uuid, buyer_id uuid,
  status text, cancel_reason text, seller_confirmed_at timestamptz,
  buyer_confirmed_at timestamptz, completed_at timestamptz, cancelled_at timestamptz,
  expires_at timestamptz, created_at timestamptz, version integer, created_key text,
  role text, context_type text, context_id uuid, title text, price_minor integer,
  is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid, thumbnail_ready boolean,
  context_status text, context_available boolean, other_id uuid, other_display_name text,
  other_visible boolean, other_college_id uuid, other_college_key text,
  other_college_label_ar text, other_college_label_en text, other_joined_at timestamptz,
  other_avatar_media_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  if v_member is null or p_deal is null then
    return;
  end if;
  return query
  select r.deal_id, r.conversation_id, r.message_id, r.seller_id, r.buyer_id, r.status,
         r.cancel_reason, r.seller_confirmed_at, r.buyer_confirmed_at, r.completed_at,
         r.cancelled_at, r.expires_at, r.created_at, r.version, r.created_key, r.role,
         r.context_type, r.context_id, r.title, r.price_minor, r.is_negotiable, r.budget_minor,
         r.thumbnail_media_id, r.thumbnail_ready, r.context_status, r.context_available,
         r.other_id, r.other_display_name, r.other_visible, r.other_college_id,
         r.other_college_key, r.other_college_label_ar, r.other_college_label_en,
         r.other_joined_at, r.other_avatar_media_id
    from app.member_deal_rows(v_member, p_deal, null, null, null, 1) r;
end;
$$;
comment on function app.deal_detail(uuid) is
  'Task 6.1, API068, FR66: one deal of the session member, or no row.';
grant execute on function app.deal_detail(uuid) to souq_web;

-- 6d. API067: the session member's deals (as seller or buyer), newest first.
create function app.my_deals(p_status text, p_after_key text, p_after_id uuid, p_limit integer)
returns table (
  deal_id uuid, conversation_id uuid, message_id uuid, seller_id uuid, buyer_id uuid,
  status text, cancel_reason text, seller_confirmed_at timestamptz,
  buyer_confirmed_at timestamptz, completed_at timestamptz, cancelled_at timestamptz,
  expires_at timestamptz, created_at timestamptz, version integer, created_key text,
  role text, context_type text, context_id uuid, title text, price_minor integer,
  is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid, thumbnail_ready boolean,
  context_status text, context_available boolean, other_id uuid, other_display_name text,
  other_visible boolean, other_college_id uuid, other_college_key text,
  other_college_label_ar text, other_college_label_en text, other_joined_at timestamptz,
  other_avatar_media_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  if p_limit is null or p_limit < 1 or p_limit > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'limit', 'out_of_range');
  end if;
  return query
  select r.deal_id, r.conversation_id, r.message_id, r.seller_id, r.buyer_id, r.status,
         r.cancel_reason, r.seller_confirmed_at, r.buyer_confirmed_at, r.completed_at,
         r.cancelled_at, r.expires_at, r.created_at, r.version, r.created_key, r.role,
         r.context_type, r.context_id, r.title, r.price_minor, r.is_negotiable, r.budget_minor,
         r.thumbnail_media_id, r.thumbnail_ready, r.context_status, r.context_available,
         r.other_id, r.other_display_name, r.other_visible, r.other_college_id,
         r.other_college_key, r.other_college_label_ar, r.other_college_label_en,
         r.other_joined_at, r.other_avatar_media_id
    from app.member_deal_rows(v_member, null, p_status, p_after_key, p_after_id, p_limit) r;
end;
$$;
comment on function app.my_deals(text, text, uuid, integer) is
  'Task 6.1, API067, FR66: the session member''s deals, newest first, in the state of now.';
grant execute on function app.my_deals(text, text, uuid, integer) to souq_web;

-- 6e. API053 with the deal columns (DEC106 a, f and the owner's addition 1):
--  - deal_open: the context takes a new deal now (app.deal_context_open);
--  - deal_exists: the context has a deal that is not cancelled now, in any conversation (BR35);
--  - deal_here: this conversation has such a deal (its card shows; else a sold listing or found
--    request shows one line, owner's addition 1).
drop function app.conversation_detail(uuid);
create function app.conversation_detail(p_id uuid)
returns table (
  conversation_id uuid, role text, context_type text, context_id uuid, title text,
  price_minor integer, is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid,
  thumbnail_ready boolean, context_status text, context_available boolean,
  current_price_minor integer, current_is_negotiable boolean, current_budget_minor integer,
  other_id uuid, other_display_name text, other_visible boolean, other_college_id uuid,
  other_college_key text, other_college_label_ar text, other_college_label_en text,
  other_joined_at timestamptz, other_avatar_media_id uuid, last_seq bigint,
  my_last_read_seq bigint, unread_count integer, last_activity_at timestamptz,
  has_pending_offer boolean, blocked boolean, blocked_by_me boolean,
  deal_open boolean, deal_exists boolean, deal_here boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
  v_now timestamptz := app.app_now();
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
         app.pair_blocked(v_member, r.other_id),
         exists (select 1 from public.block b
                  where b.blocker_id = v_member and b.blocked_id = r.other_id),
         app.deal_context_open(c.listing_id, c.wanted_id, v_now),
         app.deal_on_context(c.listing_id, c.wanted_id, v_now),
         exists (select 1 from public.deal d
                  where d.conversation_id = c.id
                    and app.deal_status_at(d.status, d.expires_at, v_now) <> 'cancelled')
    from app.conversation_rows(v_member, array[p_id]) r
    join public.conversation c on c.id = r.conversation_id;
end;
$$;
comment on function app.conversation_detail(uuid) is
  'Task 5.1 to 6.1, API053, FR28, DEC11, BR33, BR35, DEC95, DEC96, DEC106: one conversation of the session member, or no row.';
grant execute on function app.conversation_detail(uuid) to souq_web;
