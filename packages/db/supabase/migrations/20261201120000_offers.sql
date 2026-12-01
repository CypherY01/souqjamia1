-- Task 5.5 (plan/task-5.5.md, DEC93): price offers. FR33 to FR36, FR42, FR65, BR09, BR12, BR13,
-- BR33, BR41, RL08, DEC15, DEC39, DEC46, API057, API058, API113, TC14, TC15, TC43, TC44, TC45,
-- TC73.
--  1. public.offer: one price offer, bound to its message card (type offer) and its conversation's
--     parties. One pending offer per conversation is a partial unique index (BR33, TC43).
--  2. app.offer_status_at(): DEC93 a, a pending offer past expires_at is expired in every read and
--     write (as DEC87); app.expire_offers() (offer.expire, every 15 minutes) makes it lasting.
--  3. app.send_offer() (API057), app.decide_offer() (API058): chapter 07's lock order, then one
--     conditional transition on status, version and expiry (BR13, TC15, TC44, TC45).
--  4. app.cancel_offer_rows(): the cancellations with a reason (BR41, DEC39, DEC46), called by the
--     triggers on listing and wanted_request (price, negotiability, budget, closure, hiding: every
--     path that changes them, the expiry job and task 7.5 included), by
--     app.cancel_pending_for_account() (DEC39) and by task 5.7 (blocked).
--  5. Reads: app.conversation_offers() (the cards of API054), app.my_offers() (API113), and the
--     conversation rows with the pending offer (capabilities) and the inbox preview (DEC93).
--  6. Events: offer.changed and context.changed (contracts/realtime.md), and the notifications of
--     DEC93 b (fixed text, the offers email group for four of them).
-- DEC93: the site takes no payment. An accepted offer is a preliminary price agreement only: it
-- reserves nothing and changes no listing or request state (FR36, BR12). Amounts never go to
-- notifications, email, Realtime events, logs or audit.

-- 1a. The offer. RLS on and no grant (DEC77): the server reads it through app functions.
create table public.offer (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversation (id),
  message_id uuid not null references public.message (id),
  buyer_id uuid not null references public.profile (id),
  seller_id uuid not null references public.profile (id),
  amount_minor integer not null,
  reference_minor integer not null,
  reference_kind public.offer_reference_kind not null,
  status public.offer_status not null default 'pending',
  cancel_reason public.offer_cancel_reason,
  expires_at timestamptz not null,
  responded_at timestamptz,
  created_at timestamptz not null default app.app_now(),
  version integer not null default 1,
  -- BR09, TC73: 1 to 50,000 SAR.
  constraint offer_amount check (amount_minor between 100 and 5000000),
  -- FR33: offers exist only against a positive price or budget, kept as at submission.
  constraint offer_reference check (reference_minor between 1 and 5000000),
  constraint offer_parties check (buyer_id <> seller_id),
  -- DEC15, BR33: 72 hours.
  constraint offer_lifetime check (expires_at = created_at + interval '72 hours'),
  constraint offer_cancel_reason check ((status = 'cancelled') = (cancel_reason is not null)),
  constraint offer_responded check ((status = 'pending') = (responded_at is null)),
  constraint offer_version check (version >= 1),
  constraint offer_message unique (message_id)
);
alter table public.offer enable row level security;
comment on table public.offer is
  'Task 5.5, FR34, BR09, BR33, DEC93: a price offer card of a conversation (RLS on, no grant, DEC77).';

-- BR33, TC43: one pending offer per conversation, whatever the timing of two requests.
create unique index offer_one_pending on public.offer (conversation_id) where status = 'pending';
create index offer_buyer_list on public.offer (buyer_id, created_at desc, id desc);
create index offer_seller_list on public.offer (seller_id, created_at desc, id desc);
create index offer_pending_expiry on public.offer (expires_at) where status = 'pending';

-- 1b. The binding: the card message of the buyer in the same conversation, and the parties of
-- that conversation in their roles. Reads tables, so security definer with no grant.
create function app.offer_binding()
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
       and m.type = 'offer'
       and m.sender_id = new.buyer_id
       and c.buyer_id = new.buyer_id
       and c.seller_id = new.seller_id
  ) then
    raise exception using
      errcode = '23514',
      message = 'an offer is the buyer''s offer message in a conversation of its two parties',
      constraint = 'offer_binding';
  end if;
  return new;
end;
$$;
comment on function app.offer_binding() is
  'Task 5.5, BR09: an offer is the buyer''s card message in its conversation, parties in their roles.';
create trigger offer_binding
  before insert on public.offer
  for each row execute function app.offer_binding();

-- 1c. FR65: a card keeps its history. Only a pending offer changes, once, to a final state; the
-- amount, the reference, the parties, the message and the times never change.
create function app.offer_transition_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.conversation_id, new.message_id, new.buyer_id, new.seller_id,
      new.amount_minor, new.reference_minor, new.reference_kind, new.expires_at,
      new.created_at)
     is distinct from
     (old.id, old.conversation_id, old.message_id, old.buyer_id, old.seller_id,
      old.amount_minor, old.reference_minor, old.reference_kind, old.expires_at,
      old.created_at)
     or old.status <> 'pending'
     or new.status = 'pending'
     or new.version <> old.version + 1 then
    raise exception using
      errcode = '23514',
      message = 'an offer changes once, from pending, with its version',
      constraint = 'offer_transition';
  end if;
  return new;
end;
$$;
comment on function app.offer_transition_guard() is
  'Task 5.5, FR65: a pending offer moves once to a final state; its card data never changes.';
create trigger offer_transition_guard
  before update on public.offer
  for each row execute function app.offer_transition_guard();

-- 1d. DEC93 b: the events. Fixed text (BR38), the conversation as their destination.
insert into app.notification_event (event_type, email) values
  ('offer.received', 'offers'),
  ('offer.accepted', 'offers'),
  ('offer.rejected', 'offers'),
  ('offer.cancelled', 'offers'),
  ('offer.withdrawn', 'none'),
  ('offer.expired', 'none');

-- 2a. DEC93 a: the state of an offer at a time (as app.wanted_status_at, DEC87). Internal.
create function app.offer_status_at(
  p_status public.offer_status,
  p_expires_at timestamptz,
  p_now timestamptz
)
returns public.offer_status
language sql
immutable
set search_path = ''
as $$
  select case when p_status = 'pending' and p_expires_at <= p_now
              then 'expired'::public.offer_status
              else p_status end
$$;
comment on function app.offer_status_at(public.offer_status, timestamptz, timestamptz) is
  'Task 5.5, DEC93 a: a pending offer past expires_at is expired.';

-- 2b. Internal: makes one locked, pending, past-due offer expired, and tells both parties in-app
-- (DEC93 a, b). The dedupe key keeps one notice per offer (DEC71). No grant.
create function app.offer_mark_expired(p_id uuid)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_row record;
begin
  update public.offer o
     set status = 'expired',
         responded_at = o.expires_at,
         version = o.version + 1
   where o.id = p_id
     and o.status = 'pending'
     and o.expires_at <= app.app_now()
  returning o.id, o.conversation_id, o.buyer_id, o.seller_id into v_row;
  if not found then
    return false;
  end if;
  perform app.notify(v_row.buyer_id, 'offer.expired', 'conversation', v_row.conversation_id,
    'offer.expired:' || v_row.id::text);
  perform app.notify(v_row.seller_id, 'offer.expired', 'conversation', v_row.conversation_id,
    'offer.expired:' || v_row.id::text);
  return true;
end;
$$;
comment on function app.offer_mark_expired(uuid) is
  'Task 5.5, DEC93 a: writes the expiry of a past-due pending offer and notifies both parties.';

-- 2c. offer.expire (DEC71, DEC93 a): one batch of past-due pending offers, oldest end first.
create function app.expire_offers(p_limit integer)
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
    select o.id
      from public.offer o
     where o.status = 'pending' and o.expires_at <= app.app_now()
     order by o.expires_at, o.id
     limit p_limit
       for update skip locked
  loop
    if app.offer_mark_expired(v_id) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;
comment on function app.expire_offers(integer) is
  'Task 5.5, DEC93 a: expires one batch of past-due pending offers (offer.expire).';
grant execute on function app.expire_offers(integer) to souq_worker;

-- 4. Internal (BR41, DEC39, DEC46): cancels the given offers that are still pending, locked in
-- id order (chapter 07: after the account rows, the pair and the context the caller holds), with
-- the reason. A past-due one is written expired instead (DEC93 a). The party who did not cause it
-- is notified (DEC93 b): the buyer when p_cause is the seller, else the seller. Returns how many it
-- cancelled. No grant.
create function app.cancel_offer_rows(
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
    perform app.notify(
      case when p_cause = v_row.seller_id then v_row.buyer_id else v_row.seller_id end,
      'offer.cancelled', 'conversation', v_row.conversation_id,
      'offer.cancelled:' || v_row.id::text);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.cancel_offer_rows(uuid[], public.offer_cancel_reason, uuid) is
  'Task 5.5, BR41, DEC39, DEC46: cancels pending offers with a reason and notifies the other party.';

-- 4a. BR41 and the closures of a listing (chapter 06): a new positive price cancels the pending
-- offers of its conversations with price_changed; free (0) or not negotiable, made_free_or_fixed;
-- sold, archived or hidden by moderation (task 7.5), context_closed. Accepted offers stay (BR41).
-- context.changed goes to each of its conversations. The trigger runs under the listing's row
-- lock, so the offers are locked after the context (chapter 07). Reads tables: security definer,
-- no grant.
create function app.listing_offer_effects()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason public.offer_cancel_reason;
  v_ids uuid[];
  v_conversation uuid;
begin
  if new.status <> 'active' or new.moderation_hidden_at is not null then
    v_reason := 'context_closed';
  elsif new.price_minor = 0 or not new.is_negotiable then
    v_reason := 'made_free_or_fixed';
  elsif new.price_minor <> old.price_minor then
    v_reason := 'price_changed';
  end if;

  if v_reason is not null then
    select pg_catalog.array_agg(o.id) into v_ids
      from public.offer o
      join public.conversation c on c.id = o.conversation_id
     where c.listing_id = new.id and o.status = 'pending';
    if v_ids is not null then
      perform app.cancel_offer_rows(v_ids, v_reason, new.seller_id);
    end if;
  end if;

  for v_conversation in
    select c.id from public.conversation c where c.listing_id = new.id order by c.id
  loop
    perform app.realtime_notify('conversation:' || v_conversation::text, 'context.changed',
      pg_catalog.jsonb_build_object('conversation_id', v_conversation));
  end loop;
  return null;
end;
$$;
comment on function app.listing_offer_effects() is
  'Task 5.5, BR41: a listing''s price, negotiability or closure cancels its pending offers.';
revoke all on function app.listing_offer_effects() from public;
create trigger listing_offer_effects
  after update of price_minor, is_negotiable, status, moderation_hidden_at on public.listing
  for each row
  when ((new.price_minor, new.is_negotiable, new.status, new.moderation_hidden_at)
        is distinct from
        (old.price_minor, old.is_negotiable, old.status, old.moderation_hidden_at))
  execute function app.listing_offer_effects();

-- 4b. DEC46 and the closures of a wanted request: another positive budget, price_changed; no
-- budget or zero, made_free_or_fixed; found, closed (the expiry of wanted.expire included, DEC93
-- f) or hidden, context_closed. The requester is the buyer, so the seller is notified.
create function app.wanted_offer_effects()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason public.offer_cancel_reason;
  v_ids uuid[];
  v_conversation uuid;
begin
  if new.status <> 'active' or new.moderation_hidden_at is not null then
    v_reason := 'context_closed';
  elsif new.budget_minor is null or new.budget_minor = 0 then
    if old.budget_minor is distinct from new.budget_minor then
      v_reason := 'made_free_or_fixed';
    end if;
  elsif new.budget_minor is distinct from old.budget_minor then
    v_reason := 'price_changed';
  end if;

  if v_reason is not null then
    select pg_catalog.array_agg(o.id) into v_ids
      from public.offer o
      join public.conversation c on c.id = o.conversation_id
     where c.wanted_id = new.id and o.status = 'pending';
    if v_ids is not null then
      perform app.cancel_offer_rows(v_ids, v_reason, new.requester_id);
    end if;
  end if;

  for v_conversation in
    select c.id from public.conversation c where c.wanted_id = new.id order by c.id
  loop
    perform app.realtime_notify('conversation:' || v_conversation::text, 'context.changed',
      pg_catalog.jsonb_build_object('conversation_id', v_conversation));
  end loop;
  return null;
end;
$$;
comment on function app.wanted_offer_effects() is
  'Task 5.5, DEC46, BR41: a request''s budget or closure cancels its pending offers.';
revoke all on function app.wanted_offer_effects() from public;
create trigger wanted_offer_effects
  after update of budget_minor, status, moderation_hidden_at on public.wanted_request
  for each row
  when ((new.budget_minor, new.status, new.moderation_hidden_at)
        is distinct from
        (old.budget_minor, old.status, old.moderation_hidden_at))
  execute function app.wanted_offer_effects();

-- 4c. DEC39: a deletion request, a suspension and a ban cancel the account's pending offers, as
-- buyer or seller, with account_restricted (the caller holds the account row FOR UPDATE, first in
-- chapter 07's order). Tasks 5.6 and 6.1 add the meetups and the deals to this function.
create or replace function app.cancel_pending_for_account(p_user_id uuid, p_reason text)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  if p_user_id is null or p_reason is distinct from 'account_restricted' then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  select pg_catalog.array_agg(o.id) into v_ids
    from public.offer o
   where o.status = 'pending'
     and (o.buyer_id = p_user_id or o.seller_id = p_user_id);
  if v_ids is null then
    return 0;
  end if;
  return app.cancel_offer_rows(v_ids, 'account_restricted', p_user_id);
end;
$$;
comment on function app.cancel_pending_for_account(uuid, text) is
  'DEC39: cancels the pending deals, offers and meetups of an account (offers from task 5.5; 5.6, 6.1).';

-- 6a. offer.changed on the conversation at creation and at each change of state, with the
-- contract's fields only (never the amount).
create function app.offer_realtime()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.realtime_notify('conversation:' || new.conversation_id::text, 'offer.changed',
    pg_catalog.jsonb_build_object('conversation_id', new.conversation_id,
                                  'offer_id', new.id,
                                  'status', new.status,
                                  'version', new.version));
  return null;
end;
$$;
comment on function app.offer_realtime() is
  'Task 5.5: offer.changed (content-free) when an offer is created or changes state.';
revoke all on function app.offer_realtime() from public;
create trigger offer_realtime
  after insert or update of status on public.offer
  for each row execute function app.offer_realtime();

-- 3a. API057 (FR33, FR34, FR42, BR09, BR30, BR33, DEC15, DEC90, DEC93 d, e, RL08, TC14, TC43,
-- TC73). Order:
--  1. app.assert_active_member(), the amount (VALIDATION_FAILED on amount_minor), the conversation
--     of a party (else NOT_FOUND, TC12).
--  2. DEC93 d: a retry under the same client_message_id returns the saved offer when the amount is
--     the same; anything else (another amount, a text message) is IDEMPOTENCY_CONFLICT. Checked
--     again under the locks.
--  3. Chapter 07: both account rows FOR SHARE in id order, the pair, the context FOR SHARE, then
--     the conversation FOR UPDATE (it allocates message_seq).
--  4. The buyer only (FORBIDDEN otherwise, BR09); the other party not hidden (FORBIDDEN, DEC90).
--  5. BR30/DEC12: task 5.7 checks the block here, under the pair lock.
--  6. FR42: the context visible and active now (a request by DEC87), else CONTEXT_CLOSED; a free,
--     non-negotiable or budgetless context is NOT_ALLOWED_FOR_CONTEXT (FR33, BR08).
--  7. BR33: a past-due pending offer is written expired first; a pending one left is
--     STATE_CONFLICT (the partial unique index is the guarantee).
--  8. RL08 (DEC93 e): success quotas, created offers only, a key shared with meetups (task 5.6).
--  9. The message card (type offer, no text), the offer with the reference of now, and the
--     seller's notification.
create function app.send_offer(p_conversation uuid, p_client_message_id uuid, p_amount integer)
returns table (offer_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_buyer uuid;
  v_seller uuid;
  v_listing uuid;
  v_wanted uuid;
  v_saved_offer uuid;
  v_saved_amount integer;
  v_saved_type public.message_type;
  v_found boolean;
  v_reference integer;
  v_kind public.offer_reference_kind;
  v_open boolean;
  v_listing_row record;
  v_wanted_row record;
  v_stale uuid;
  v_seq bigint;
  v_message uuid;
  v_id uuid;
begin
  if p_conversation is null or p_client_message_id is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if p_amount is null then
    perform app.raise_api_error('VALIDATION_FAILED', 'amount_minor', 'required');
  end if;
  if p_amount < 100 then
    perform app.raise_api_error('VALIDATION_FAILED', 'amount_minor', 'too_small');
  end if;
  if p_amount > 5000000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'amount_minor', 'too_big');
  end if;

  select c.buyer_id, c.seller_id, c.listing_id, c.wanted_id
    into v_buyer, v_seller, v_listing, v_wanted
    from public.conversation c
   where c.id = p_conversation
     and rls.is_conversation_participant(c.id);
  if v_buyer is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;

  -- 2. DEC93 d.
  for v_pass in 1 .. 2 loop
    select true, m.type, o.id, o.amount_minor
      into v_found, v_saved_type, v_saved_offer, v_saved_amount
      from public.message m
      left join public.offer o on o.message_id = m.id
     where m.conversation_id = p_conversation
       and m.sender_id = v_member
       and m.client_message_id = p_client_message_id;
    if v_found then
      if v_saved_type <> 'offer' or v_saved_amount is distinct from p_amount then
        perform app.raise_api_error('IDEMPOTENCY_CONFLICT');
      end if;
      return query select v_saved_offer, false;
      return;
    end if;
    exit when v_pass = 2;

    -- 3. Chapter 07.
    perform 1
       from public.account_control a
      where a.user_id in (v_buyer, v_seller)
      order by a.user_id
        for share;
    perform app.lock_pair(v_buyer, v_seller);
    if v_listing is not null then
      perform 1 from public.listing l where l.id = v_listing for share;
    else
      perform 1 from public.wanted_request w where w.id = v_wanted for share;
    end if;
    perform 1 from public.conversation c where c.id = p_conversation for update;
  end loop;

  -- 4. BR09, DEC90.
  if v_member <> v_buyer then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  if not app.public_profile_visible(v_seller) then
    perform app.raise_api_error('FORBIDDEN');
  end if;

  -- 5. BR30/DEC12: task 5.7 checks the block here, under the pair lock.

  -- 6. FR42, FR33.
  if v_listing is not null then
    select l.status, l.price_minor, l.is_negotiable into v_listing_row
      from public.listing l where l.id = v_listing;
    v_open := v_listing_row.status = 'active' and app.public_listing_visible(v_listing);
    if not v_open then
      perform app.raise_api_error('CONTEXT_CLOSED');
    end if;
    if v_listing_row.price_minor = 0 or not v_listing_row.is_negotiable then
      perform app.raise_api_error('NOT_ALLOWED_FOR_CONTEXT');
    end if;
    v_reference := v_listing_row.price_minor;
    v_kind := 'listing_price';
  else
    select w.status, w.expires_at, w.budget_minor into v_wanted_row
      from public.wanted_request w where w.id = v_wanted;
    v_open := app.wanted_status_at(v_wanted_row.status, v_wanted_row.expires_at, v_now) = 'active'
              and app.public_wanted_visible(v_wanted);
    if not v_open then
      perform app.raise_api_error('CONTEXT_CLOSED');
    end if;
    if v_wanted_row.budget_minor is null or v_wanted_row.budget_minor = 0 then
      perform app.raise_api_error('NOT_ALLOWED_FOR_CONTEXT');
    end if;
    v_reference := v_wanted_row.budget_minor;
    v_kind := 'wanted_budget';
  end if;

  -- 7. BR33, DEC93 a.
  select o.id into v_stale
    from public.offer o
   where o.conversation_id = p_conversation and o.status = 'pending'
     for update;
  if v_stale is not null then
    perform app.offer_mark_expired(v_stale);
    if exists (select 1 from public.offer o
                where o.conversation_id = p_conversation and o.status = 'pending') then
      perform app.raise_api_error('STATE_CONFLICT');
    end if;
  end if;

  -- 8. RL08.
  perform app.rate_limit_take('RL08:conversation_hour',
    pg_catalog.sha256(pg_catalog.convert_to(p_conversation::text, 'UTF8')), 10, '1 hour');
  perform app.rate_limit_take('RL08:member_hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 60, '1 hour');

  -- 9. DEC13: the card's number under the conversation's lock.
  update public.conversation c
     set last_seq = c.last_seq + 1,
         last_activity_at = v_now,
         version = c.version + 1
   where c.id = p_conversation
  returning c.last_seq into v_seq;

  insert into public.message (conversation_id, message_seq, sender_id, type, body,
                              client_message_id, created_at)
  values (p_conversation, v_seq, v_member, 'offer', null, p_client_message_id, v_now)
  returning id into v_message;

  insert into public.offer (conversation_id, message_id, buyer_id, seller_id, amount_minor,
                            reference_minor, reference_kind, expires_at, created_at)
  values (p_conversation, v_message, v_buyer, v_seller, p_amount, v_reference, v_kind,
          v_now + interval '72 hours', v_now)
  returning id into v_id;

  perform app.notify(v_seller, 'offer.received', 'conversation', p_conversation,
    'offer.received:' || v_id::text);

  return query select v_id, true;
end;
$$;
comment on function app.send_offer(uuid, uuid, integer) is
  'Task 5.5, API057, FR33, FR34, BR09, BR33, RL08, DEC93: the buyer''s price offer card, or the saved one.';
grant execute on function app.send_offer(uuid, uuid, integer) to souq_web;

-- 3b. API058 (FR35, FR36, FR42, FR65, BR12, BR13, BR30, DEC14, DEC93, TC15, TC44, TC45). Order:
--  1. app.assert_active_member() and the input; the Idempotency-Key's saved result (UC12: a true
--     logical retry returns it).
--  2. The offer of a conversation of the caller (else NOT_FOUND, TC12): accept and reject are the
--     seller's, withdraw the buyer's (else FORBIDDEN, TC15).
--  3. Chapter 07: both account rows FOR SHARE in id order, the pair, the context FOR SHARE, the
--     conversation FOR SHARE, then the offer FOR UPDATE. A closure (sold, archived, closed, a price
--     change) locks the context first too, so the first to lock it wins and the other sees its
--     result (TC45).
--  4. One conditional transition (BR13): pending, the expected version and not past expires_at,
--     else STATE_CONFLICT (TC15, TC44). An acceptance also needs the other party not hidden
--     (FORBIDDEN) and the context open now (CONTEXT_CLOSED, FR42); BR30's place for task 5.7.
--     Reject and withdraw stay possible: they only end the offer.
--  5. The notification of DEC93 b. Acceptance reserves nothing and changes no context (FR36).
create function app.decide_offer(
  p_offer uuid,
  p_action text,
  p_expected_version integer,
  p_key uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_route constant text := 'PATCH /api/offers/{id}';
  v_input jsonb;
  v_prior jsonb;
  v_row record;
  v_status public.offer_status;
  v_open boolean;
begin
  if p_offer is null or p_key is null or p_expected_version is null
     or p_action is null or p_action not in ('accept', 'reject', 'withdraw') then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  v_input := pg_catalog.jsonb_build_object('offer_id', p_offer, 'action', p_action,
                                           'expected_version', p_expected_version);
  v_prior := app.idempotency_claim(v_route, p_key, v_input);
  if v_prior is not null then
    return (v_prior ->> 'offer_id')::uuid;
  end if;

  select o.id, o.conversation_id, o.buyer_id, o.seller_id, c.listing_id, c.wanted_id
    into v_row
    from public.offer o
    join public.conversation c on c.id = o.conversation_id
   where o.id = p_offer
     and rls.is_conversation_participant(c.id);
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if (p_action in ('accept', 'reject') and v_member <> v_row.seller_id)
     or (p_action = 'withdraw' and v_member <> v_row.buyer_id) then
    perform app.raise_api_error('FORBIDDEN');
  end if;

  -- 3. Chapter 07.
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
  select o.status into v_status
    from public.offer o
   where o.id = p_offer
     and o.version = p_expected_version
     and o.status = 'pending'
     and o.expires_at > v_now
     for update;
  if v_status is null then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  if p_action = 'accept' then
    if not app.public_profile_visible(v_row.buyer_id) then
      perform app.raise_api_error('FORBIDDEN');
    end if;
    -- BR30/DEC12: task 5.7 checks the block here, under the pair lock.
    if v_row.listing_id is not null then
      select l.status = 'active' and app.public_listing_visible(l.id) into v_open
        from public.listing l where l.id = v_row.listing_id;
    else
      select app.wanted_status_at(w.status, w.expires_at, v_now) = 'active'
             and app.public_wanted_visible(w.id) into v_open
        from public.wanted_request w where w.id = v_row.wanted_id;
    end if;
    if not coalesce(v_open, false) then
      perform app.raise_api_error('CONTEXT_CLOSED');
    end if;
  end if;

  update public.offer o
     set status = case p_action when 'accept' then 'accepted'
                                when 'reject' then 'rejected'
                                else 'withdrawn' end::public.offer_status,
         responded_at = v_now,
         version = o.version + 1
   where o.id = p_offer;

  if p_action = 'withdraw' then
    perform app.notify(v_row.seller_id, 'offer.withdrawn', 'conversation', v_row.conversation_id,
      'offer.withdrawn:' || p_offer::text);
  elsif p_action = 'accept' then
    perform app.notify(v_row.buyer_id, 'offer.accepted', 'conversation', v_row.conversation_id,
      'offer.accepted:' || p_offer::text);
  else
    perform app.notify(v_row.buyer_id, 'offer.rejected', 'conversation', v_row.conversation_id,
      'offer.rejected:' || p_offer::text);
  end if;

  perform app.idempotency_complete(v_route, p_key,
    pg_catalog.jsonb_build_object('offer_id', p_offer));
  return p_offer;
end;
$$;
comment on function app.decide_offer(uuid, text, integer, uuid) is
  'Task 5.5, API058, FR35, FR65, BR13, DEC93: accepts, rejects or withdraws a pending offer once.';
grant execute on function app.decide_offer(uuid, text, integer, uuid) to souq_web;

-- 5a. The cards of API054 and API058's answer: the offers of the given messages, or of the given
-- offer ids, of a conversation the reader is a party of (no row for anyone else), with the state
-- of now (DEC93 a).
create function app.conversation_offers(p_conversation uuid, p_message_ids uuid[])
returns table (
  offer_id uuid,
  conversation_id uuid,
  message_id uuid,
  buyer_id uuid,
  seller_id uuid,
  amount_minor integer,
  reference_minor integer,
  reference_kind text,
  status text,
  cancel_reason text,
  expires_at timestamptz,
  responded_at timestamptz,
  created_at timestamptz,
  version integer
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
  select o.id, o.conversation_id, o.message_id, o.buyer_id, o.seller_id, o.amount_minor,
         o.reference_minor, o.reference_kind::text,
         app.offer_status_at(o.status, o.expires_at, v_now)::text,
         o.cancel_reason::text, o.expires_at,
         case when o.status = 'pending' and o.expires_at <= v_now then o.expires_at
              else o.responded_at end,
         o.created_at, o.version
    from public.offer o
   where o.conversation_id = p_conversation
     and o.message_id = any (coalesce(p_message_ids, '{}'::uuid[]))
   order by o.created_at, o.id;
end;
$$;
comment on function app.conversation_offers(uuid, uuid[]) is
  'Task 5.5, API054, FR34: the offer cards of a conversation''s messages, for its parties only.';
grant execute on function app.conversation_offers(uuid, uuid[]) to souq_web;

-- 5b. API058's answer: one offer of a conversation of the reader, or no row (NOT_FOUND).
create function app.offer_detail(p_offer uuid)
returns table (
  offer_id uuid,
  conversation_id uuid,
  message_id uuid,
  buyer_id uuid,
  seller_id uuid,
  amount_minor integer,
  reference_minor integer,
  reference_kind text,
  status text,
  cancel_reason text,
  expires_at timestamptz,
  responded_at timestamptz,
  created_at timestamptz,
  version integer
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
  if v_member is null or p_offer is null then
    return;
  end if;
  return query
  select o.id, o.conversation_id, o.message_id, o.buyer_id, o.seller_id, o.amount_minor,
         o.reference_minor, o.reference_kind::text,
         app.offer_status_at(o.status, o.expires_at, v_now)::text,
         o.cancel_reason::text, o.expires_at,
         case when o.status = 'pending' and o.expires_at <= v_now then o.expires_at
              else o.responded_at end,
         o.created_at, o.version
    from public.offer o
   where o.id = p_offer
     and rls.is_conversation_participant(o.conversation_id);
end;
$$;
comment on function app.offer_detail(uuid) is
  'Task 5.5, API058: one offer of a conversation of the reader, or no row.';
grant execute on function app.offer_detail(uuid) to souq_web;

-- 5c. The conversation rows (API052, API053), as in task 5.3, with:
--  - has_pending_offer: a pending offer not past its end (the offer capability, BR33);
--  - last_message_offer_amount: the amount of the last message's offer card, for the inbox
--    preview «عرض سعر: 350 ريال» (DEC93 h). The inbox is private to the two parties; the amount
--    never reaches a notification, an email or an event.
-- Internal, no grant. The return type changes, so the three functions are created again.
drop function app.my_conversations(text, text, uuid, integer);
drop function app.conversation_detail(uuid);
drop function app.conversation_rows(uuid, uuid[]);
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
  activity_key text,
  last_message_preview text,
  last_message_mine boolean,
  last_message_image_count integer,
  last_message_offer_amount integer,
  has_pending_offer boolean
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
         (select pg_catalog.count(*)::integer
            from public.message u
           where u.conversation_id = c.id
             and u.message_seq > m.last_read_seq
             and u.type <> 'system'
             and u.sender_id is distinct from p_member),
         c.last_activity_at,
         c.last_activity_at::text,
         case when lm.body is not null then
           pg_catalog.left(pg_catalog.regexp_replace(lm.body, '\s+', ' ', 'g'), 80) end,
         coalesce(lm.sender_id = p_member, false),
         coalesce((select pg_catalog.count(*)::integer
                     from public.message_attachment t
                    where t.message_id = lm.id), 0),
         (select f.amount_minor from public.offer f where f.message_id = lm.id),
         exists (select 1
                   from public.offer p
                  where p.conversation_id = c.id
                    and p.status = 'pending'
                    and p.expires_at > app.app_now())
    from public.conversation c
    join public.conversation_member m on m.conversation_id = c.id and m.user_id = p_member
    join public.profile o
      on o.id = case when c.buyer_id = p_member then c.seller_id else c.buyer_id end
    left join public.college g on g.id = o.college_id
    left join public.listing l on l.id = c.listing_id
    left join public.wanted_request w on w.id = c.wanted_id
    left join lateral (
      select x.id, x.body, x.sender_id
        from public.message x
       where x.conversation_id = c.id
       order by x.message_seq desc
       limit 1
    ) lm on true
    cross join lateral (select app.public_profile_visible(o.id) as visible) v
   where c.id = any (p_ids)
$$;
comment on function app.conversation_rows(uuid, uuid[]) is
  'Task 5.2, 5.3 and 5.5, DEC11, DEC89, DEC90, DEC91, DEC93, BR31, BR33: the summary columns of the member''s conversations.';

-- API052 (FR30, DEC89, DEC90, DEC91, DEC93 h), as in task 5.3 with last_message_offer_amount.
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
  activity_key text,
  last_message_preview text,
  last_message_mine boolean,
  last_message_image_count integer,
  last_message_offer_amount integer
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
         r.unread_count, r.last_activity_at, r.activity_key, r.last_message_preview,
         r.last_message_mine, r.last_message_image_count, r.last_message_offer_amount
    from app.conversation_rows(v_member, coalesce(v_ids, '{}'::uuid[])) r
   order by r.last_activity_at desc, r.conversation_id desc;
end;
$$;
comment on function app.my_conversations(text, text, uuid, integer) is
  'Task 5.2, 5.3 and 5.5, API052, FR30, DEC89, DEC90, DEC91, DEC93: the session member''s inbox, latest activity first.';
grant execute on function app.my_conversations(text, text, uuid, integer) to souq_web;

-- API053 (FR28, FR32, DEC11, TC12), as in task 5.1 with has_pending_offer (BR33).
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
  has_pending_offer boolean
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
         r.my_last_read_seq, r.unread_count, r.last_activity_at, r.has_pending_offer
    from app.conversation_rows(v_member, array[p_id]) r;
end;
$$;
comment on function app.conversation_detail(uuid) is
  'Task 5.1 and 5.5, API053, FR28, DEC11, BR33: one conversation of the session member, or no row.';
grant execute on function app.conversation_detail(uuid) to souq_web;

-- 5d. API113 (FR34, FR35): the member's sent (as buyer) or received (as seller) offers, newest
-- first, with the state of now (DEC93 a): the status filter compares the state of now too. The
-- context and the other party come from the conversation rows (DEC89: a hidden party keeps the
-- name only). Cursor: (created_at as text, id).
create function app.my_offers(
  p_role text,
  p_status text,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  offer_id uuid,
  conversation_id uuid,
  message_id uuid,
  buyer_id uuid,
  seller_id uuid,
  amount_minor integer,
  reference_minor integer,
  reference_kind text,
  status text,
  cancel_reason text,
  expires_at timestamptz,
  responded_at timestamptz,
  created_at timestamptz,
  version integer,
  created_key text,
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
  other_avatar_media_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
  v_now timestamptz := app.app_now();
  v_after timestamptz;
  v_status public.offer_status;
begin
  if p_role is null or p_role not in ('sent', 'received') then
    perform app.raise_api_error('BAD_REQUEST', 'role', 'invalid_value');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'limit', 'out_of_range');
  end if;
  if p_status is not null then
    if p_status not in ('pending', 'accepted', 'rejected', 'withdrawn', 'expired', 'cancelled') then
      perform app.raise_api_error('BAD_REQUEST', 'status', 'invalid_value');
    end if;
    v_status := p_status::public.offer_status;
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
    select o.id, o.conversation_id, o.message_id, o.buyer_id, o.seller_id, o.amount_minor,
           o.reference_minor, o.reference_kind, o.status, o.cancel_reason, o.expires_at,
           o.responded_at, o.created_at, o.version
      from public.offer o
     where (case when p_role = 'sent' then o.buyer_id else o.seller_id end) = v_member
       and (v_status is null or app.offer_status_at(o.status, o.expires_at, v_now) = v_status)
       and (p_after_id is null or (o.created_at, o.id) < (v_after, p_after_id))
     order by o.created_at desc, o.id desc
     limit p_limit
  )
  select p.id, p.conversation_id, p.message_id, p.buyer_id, p.seller_id, p.amount_minor,
         p.reference_minor, p.reference_kind::text,
         app.offer_status_at(p.status, p.expires_at, v_now)::text,
         p.cancel_reason::text, p.expires_at,
         case when p.status = 'pending' and p.expires_at <= v_now then p.expires_at
              else p.responded_at end,
         p.created_at, p.version, p.created_at::text,
         r.context_type, r.context_id, r.title, r.price_minor, r.is_negotiable, r.budget_minor,
         r.thumbnail_media_id, r.thumbnail_ready, r.context_status, r.context_available,
         r.other_id, r.other_display_name, r.other_visible, r.other_college_id,
         r.other_college_key, r.other_college_label_ar, r.other_college_label_en,
         r.other_joined_at, r.other_avatar_media_id
    from picked p
    join app.conversation_rows(
           v_member, (select pg_catalog.array_agg(distinct x.conversation_id) from picked x)) r
      on r.conversation_id = p.conversation_id
   order by p.created_at desc, p.id desc;
end;
$$;
comment on function app.my_offers(text, text, text, uuid, integer) is
  'Task 5.5, API113, FR34, FR35, DEC93: the session member''s sent or received offers, newest first.';
grant execute on function app.my_offers(text, text, text, uuid, integer) to souq_web;
