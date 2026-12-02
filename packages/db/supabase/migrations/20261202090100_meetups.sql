-- Task 5.6 (plan/task-5.6.md, DEC94): meetup proposals. FR37, FR38, FR39 without attendance
-- (DEC47), FR42, FR65, BR10, BR14, BR34, RL08, DEC28, DEC39, DEC44, API059, API060, TC16, TC46,
-- TC47 (late cancellation only).
--  1. public.meetup: one proposal, bound to its message card (type meetup) and its conversation's
--     parties. The place is exactly one of a meeting point or a short text (DEC44); the time is 30
--     minutes to 30 days after its creation (BR14), stored UTC, shown in Asia/Riyadh.
--  2. app.meetup_status_at(): DEC94 b, an unanswered proposal past its time is expired in every
--     read and write; app.expire_meetups() (meetup.expire, 15 minutes) makes it lasting.
--  3. app.propose_meetup() (API059), app.decide_meetup() (API060): chapter 07's lock order, then
--     one conditional transition on status, version and time (BR34).
--  4. Cancellations with a reason: app.cancel_meetup_rows(), called by the context triggers
--     (context_closed, DEC94 h: proposals only, accepted meetings stay), by
--     app.cancel_pending_for_account() (DEC39) and by task 5.7 (blocked).
--  5. app.meetup_reminders() (meetup.remind, 5 minutes): one reminder two hours before an
--     accepted meeting, only when it was accepted before that point (SEC11, DEC94 g).
--  6. Reads: app.conversation_meetups(), app.meetup_detail(), and the conversation rows with the
--     future meetup count (capability) and the last message's type (inbox preview, DEC94 l).
--  7. Events: meetup.changed (contracts/realtime.md) and the notifications of DEC94 f.
-- Privacy (DEC94 a, f): the place text and the note are member text. They never reach a
-- notification, an email, a Realtime event, a log or the audit. No GPS coordinates (BR10).

-- 1a. The meetup. RLS on and no grant (DEC77): the server reads it through app functions.
create table public.meetup (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversation (id),
  message_id uuid not null references public.message (id),
  proposer_id uuid not null references public.profile (id),
  recipient_id uuid not null references public.profile (id),
  location_id uuid references public.meeting_point (id),
  place_text text,
  scheduled_at timestamptz not null,
  timezone text not null default 'Asia/Riyadh',
  note text,
  status public.meetup_status not null default 'proposed',
  replaces_id uuid references public.meetup (id),
  responded_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason public.meetup_cancel_reason,
  late_cancel boolean not null default false,
  created_at timestamptz not null default app.app_now(),
  version integer not null default 1,
  -- DEC44: exactly one place.
  constraint meetup_place_one check (pg_catalog.num_nonnulls(location_id, place_text) = 1),
  -- DEC28, DEC94 a: a short text, stored normalized, without control or bidi characters.
  constraint meetup_place_text check (
    place_text is null or (
      place_text = app.normalize_text(place_text)
      and pg_catalog.strpos(place_text, E'\n') = 0
      and pg_catalog.char_length(place_text) between 1 and 120
      and place_text !~ U&'[!0001-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!'
    )
  ),
  constraint meetup_note check (
    note is null or (
      note = app.normalize_text(note)
      and pg_catalog.strpos(note, E'\r') = 0
      and pg_catalog.char_length(note) between 1 and 500
      and note !~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!'
    )
  ),
  constraint meetup_timezone check (timezone = 'Asia/Riyadh'),
  constraint meetup_parties check (proposer_id <> recipient_id),
  -- BR14: 30 minutes to 30 days ahead of its proposal.
  constraint meetup_window check (
    scheduled_at >= created_at + interval '30 minutes'
    and scheduled_at <= created_at + interval '30 days'
  ),
  constraint meetup_cancelled check (
    (status = 'cancelled') = (cancelled_at is not null)
    and (status = 'cancelled') = (cancel_reason is not null)
  ),
  constraint meetup_late check (not late_cancel or status = 'cancelled'),
  constraint meetup_responded check (status not in ('accepted', 'rejected') or responded_at is not null),
  constraint meetup_version check (version >= 1),
  constraint meetup_message unique (message_id)
);
alter table public.meetup enable row level security;
comment on table public.meetup is
  'Task 5.6, FR37, FR38, BR14, DEC44, DEC94: a meetup proposal card of a conversation (RLS on, no grant, DEC77).';

create index meetup_conversation_time on public.meetup (conversation_id, scheduled_at)
  where status in ('proposed', 'accepted');
create index meetup_proposed_time on public.meetup (scheduled_at) where status = 'proposed';
create index meetup_accepted_time on public.meetup (scheduled_at) where status = 'accepted';

-- 1b. The binding: the proposer's card message in the same conversation, the two parties of
-- that conversation, and a replaced meetup of the same conversation. Security definer, no grant.
create function app.meetup_binding()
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
       and m.type = 'meetup'
       and m.sender_id = new.proposer_id
       and ((c.buyer_id = new.proposer_id and c.seller_id = new.recipient_id)
            or (c.seller_id = new.proposer_id and c.buyer_id = new.recipient_id))
  ) or (
    new.replaces_id is not null and not exists (
      select 1 from public.meetup r
       where r.id = new.replaces_id and r.conversation_id = new.conversation_id
    )
  ) then
    raise exception using
      errcode = '23514',
      message = 'a meetup is the proposer''s card message in a conversation of its two parties',
      constraint = 'meetup_binding';
  end if;
  return new;
end;
$$;
comment on function app.meetup_binding() is
  'Task 5.6: a meetup is the proposer''s card message in its conversation, parties in their roles.';
create trigger meetup_binding
  before insert on public.meetup
  for each row execute function app.meetup_binding();

-- 1c. FR65: the card keeps its terms. proposed moves once to accepted, rejected, cancelled or
-- expired; accepted moves once to cancelled; each change raises the version by one.
create function app.meetup_transition_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.conversation_id, new.message_id, new.proposer_id, new.recipient_id,
      new.location_id, new.place_text, new.scheduled_at, new.timezone, new.note,
      new.replaces_id, new.created_at)
     is distinct from
     (old.id, old.conversation_id, old.message_id, old.proposer_id, old.recipient_id,
      old.location_id, old.place_text, old.scheduled_at, old.timezone, old.note,
      old.replaces_id, old.created_at)
     or not (
       (old.status = 'proposed' and new.status in ('accepted', 'rejected', 'cancelled', 'expired'))
       or (old.status = 'accepted' and new.status = 'cancelled')
     )
     or new.version <> old.version + 1 then
    raise exception using
      errcode = '23514',
      message = 'a meetup changes state once at a time, with its version, and keeps its terms',
      constraint = 'meetup_transition';
  end if;
  return new;
end;
$$;
comment on function app.meetup_transition_guard() is
  'Task 5.6, FR65, BR34: allowed meetup transitions; the terms never change.';
create trigger meetup_transition_guard
  before update on public.meetup
  for each row execute function app.meetup_transition_guard();

-- 1d. DEC94 f: the events. Fixed text (BR38), the conversation as their destination.
insert into app.notification_event (event_type, email) values
  ('meetup.proposed', 'meetups'),
  ('meetup.accepted', 'meetups'),
  ('meetup.rejected', 'meetups'),
  ('meetup.cancelled', 'meetups'),
  ('meetup.reminder', 'meetups');

-- 2a. DEC94 b: the state of a meetup at a time. Internal.
create function app.meetup_status_at(
  p_status public.meetup_status,
  p_scheduled_at timestamptz,
  p_now timestamptz
)
returns public.meetup_status
language sql
immutable
set search_path = ''
as $$
  select case when p_status = 'proposed' and p_scheduled_at <= p_now
              then 'expired'::public.meetup_status
              else p_status end
$$;
comment on function app.meetup_status_at(public.meetup_status, timestamptz, timestamptz) is
  'Task 5.6, DEC94 b: an unanswered proposal past its time is expired.';

-- 2b. DEC94 c: whether a meetup may still be cancelled at p_now (a proposal before its time, an
-- accepted meeting until 24 hours after it), and whether that cancellation is late (from one
-- hour before the time on, TC47). Internal.
create function app.meetup_cancellable(
  p_status public.meetup_status,
  p_scheduled_at timestamptz,
  p_now timestamptz
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_status = 'proposed' and p_scheduled_at > p_now)
      or (p_status = 'accepted' and p_now <= p_scheduled_at + interval '24 hours')
$$;
comment on function app.meetup_cancellable(public.meetup_status, timestamptz, timestamptz) is
  'Task 5.6, DEC94 c: a proposal until its time, an accepted meeting until 24 hours after it.';

-- 2c. meetup.expire (DEC71, DEC94 b): one batch of past-due proposals, oldest first. No notice.
create function app.expire_meetups(p_limit integer)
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
    select m.id
      from public.meetup m
     where m.status = 'proposed' and m.scheduled_at <= app.app_now()
     order by m.scheduled_at, m.id
     limit p_limit
       for update skip locked
  loop
    update public.meetup m
       set status = 'expired', version = m.version + 1
     where m.id = v_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.expire_meetups(integer) is
  'Task 5.6, DEC94 b: expires one batch of unanswered proposals past their time (meetup.expire).';
grant execute on function app.expire_meetups(integer) to souq_worker;

-- 4. Internal (DEC39, DEC94 h, task 5.7): cancels the given meetups that may still be cancelled,
-- locked in id order (after the account rows, the pair and the context the caller holds), with
-- the reason and the late flag of now. A past-due proposal is written expired instead. The
-- parties other than p_cause are told (both when p_cause is neither). Returns how many it
-- cancelled. No grant.
create function app.cancel_meetup_rows(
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
    if p_cause is distinct from v_row.proposer_id then
      perform app.notify(v_row.proposer_id, 'meetup.cancelled', 'conversation',
        v_row.conversation_id, 'meetup.cancelled:' || v_row.id::text);
    end if;
    if p_cause is distinct from v_row.recipient_id then
      perform app.notify(v_row.recipient_id, 'meetup.cancelled', 'conversation',
        v_row.conversation_id, 'meetup.cancelled:' || v_row.id::text);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.cancel_meetup_rows(uuid[], public.meetup_cancel_reason, uuid) is
  'Task 5.6, DEC39, DEC94 h: cancels meetups with a reason and tells the parties who did not cause it.';

-- 4a. The context triggers of task 5.5, with DEC94 h: a closure (sale, archive, a closed or
-- expired request, moderation hiding) also cancels the unanswered proposals of its conversations
-- (context_closed); accepted meetings stay with their cancellation rights (chapter 06). Price
-- and budget changes touch offers only (BR41).
create or replace function app.listing_offer_effects()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason public.offer_cancel_reason;
  v_ids uuid[];
  v_meetups uuid[];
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

  if v_reason = 'context_closed' then
    select pg_catalog.array_agg(m.id) into v_meetups
      from public.meetup m
      join public.conversation c on c.id = m.conversation_id
     where c.listing_id = new.id and m.status = 'proposed';
    if v_meetups is not null then
      perform app.cancel_meetup_rows(v_meetups, 'context_closed', null);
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
  'Task 5.5 and 5.6, BR41, DEC94 h: a listing''s price, negotiability or closure cancels its pending offers, and a closure its meetup proposals.';

create or replace function app.wanted_offer_effects()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason public.offer_cancel_reason;
  v_ids uuid[];
  v_meetups uuid[];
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

  if v_reason = 'context_closed' then
    select pg_catalog.array_agg(m.id) into v_meetups
      from public.meetup m
      join public.conversation c on c.id = m.conversation_id
     where c.wanted_id = new.id and m.status = 'proposed';
    if v_meetups is not null then
      perform app.cancel_meetup_rows(v_meetups, 'context_closed', null);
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
  'Task 5.5 and 5.6, DEC46, BR41, DEC94 h: a request''s budget or closure cancels its pending offers, and a closure its meetup proposals.';

-- 4b. DEC39: a deletion request, a suspension and a ban also cancel the account's proposed and
-- accepted meetups not yet due (account_restricted). Task 6.1 adds the deals.
create or replace function app.cancel_pending_for_account(p_user_id uuid, p_reason text)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_meetups uuid[];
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
  select pg_catalog.array_agg(m.id) into v_meetups
    from public.meetup m
   where m.status in ('proposed', 'accepted')
     and m.scheduled_at > app.app_now()
     and (m.proposer_id = p_user_id or m.recipient_id = p_user_id);
  if v_meetups is not null then
    v_count := v_count + app.cancel_meetup_rows(v_meetups, 'account_restricted', p_user_id);
  end if;
  return v_count;
end;
$$;
comment on function app.cancel_pending_for_account(uuid, text) is
  'DEC39: cancels the pending deals, offers and meetups of an account (offers 5.5, meetups 5.6; deals 6.1).';

-- 7a. meetup.changed on the conversation at creation and at each change of state, with the
-- contract's fields only (never the place, the time or the note).
create function app.meetup_realtime()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.realtime_notify('conversation:' || new.conversation_id::text, 'meetup.changed',
    pg_catalog.jsonb_build_object('conversation_id', new.conversation_id,
                                  'meetup_id', new.id,
                                  'status', new.status,
                                  'version', new.version));
  return null;
end;
$$;
comment on function app.meetup_realtime() is
  'Task 5.6: meetup.changed (content-free) when a meetup is proposed or changes state.';
revoke all on function app.meetup_realtime() from public;
create trigger meetup_realtime
  after insert or update of status on public.meetup
  for each row execute function app.meetup_realtime();

-- 3a. API059 (FR37, FR38, FR42, BR10, BR14, BR34, DEC28, DEC44, DEC94, RL08, TC16, TC46). The
-- input is MeetupInput as JSON. Order:
--  1. app.assert_active_member(), the Idempotency-Key's saved result, then the conversation of a
--     party (else NOT_FOUND, TC12).
--  2. The input: exactly one place (location_id or place_text, 1 to 120 after NFC and trim),
--     timezone Asia/Riyadh, a note of at most 500, and the time 30 minutes to 30 days from now
--     (VALIDATION_FAILED with the field).
--  3. Chapter 07: both account rows FOR SHARE in id order, the pair, the context FOR SHARE, then
--     the conversation FOR UPDATE (it allocates message_seq).
--  4. The other party not hidden (FORBIDDEN, DEC90); BR30's place for task 5.7; the context
--     visible and active now (CONTEXT_CLOSED, FR42). A free listing accepts meetups (BR08).
--  5. An active meeting point (else VALIDATION_FAILED on location_id).
--  6. DEC94 d: a replaced meetup of this conversation that may still be cancelled and is in the
--     future, cancelled now with the caller's reason (no separate notice: the new proposal is
--     the notice).
--  7. DEC94 e: at most four future non-cancelled meetups (LIMIT_REACHED), then RL08.
--  8. The card message (type meetup, no text), the meetup, and the recipient's notification.
create function app.propose_meetup(p_conversation uuid, p_key uuid, p_input jsonb)
returns table (meetup_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_route constant text := 'POST /api/conversations/{id}/meetups';
  v_prior jsonb;
  v_buyer uuid;
  v_seller uuid;
  v_listing uuid;
  v_wanted uuid;
  v_other uuid;
  v_location uuid;
  v_place text;
  v_note text;
  v_at timestamptz;
  v_replaces uuid;
  v_open boolean;
  v_row record;
  v_future integer;
  v_seq bigint;
  v_message uuid;
  v_id uuid;
begin
  if p_conversation is null or p_key is null
     or p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  v_prior := app.idempotency_claim(v_route, p_key,
    p_input || pg_catalog.jsonb_build_object('conversation_id', p_conversation));
  if v_prior is not null then
    return query select (v_prior ->> 'meetup_id')::uuid, false;
    return;
  end if;

  select c.buyer_id, c.seller_id, c.listing_id, c.wanted_id
    into v_buyer, v_seller, v_listing, v_wanted
    from public.conversation c
   where c.id = p_conversation
     and rls.is_conversation_participant(c.id);
  if v_buyer is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  v_other := case when v_member = v_buyer then v_seller else v_buyer end;

  -- 2. The input.
  if pg_catalog.num_nonnulls(p_input ->> 'location_id', p_input ->> 'place_text') <> 1 then
    perform app.raise_api_error('VALIDATION_FAILED', 'location_id', 'one_of');
  end if;
  if p_input ? 'location_id' then
    begin
      v_location := (p_input ->> 'location_id')::uuid;
    exception when others then
      perform app.raise_api_error('VALIDATION_FAILED', 'location_id', 'invalid_format');
    end;
  else
    v_place := app.normalize_text(p_input ->> 'place_text');
    if v_place = '' then
      perform app.raise_api_error('VALIDATION_FAILED', 'place_text', 'required');
    end if;
    if pg_catalog.char_length(v_place) > 120 then
      perform app.raise_api_error('VALIDATION_FAILED', 'place_text', 'too_big');
    end if;
    if pg_catalog.strpos(v_place, E'\n') > 0
       or v_place ~ U&'[!0001-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
      perform app.raise_api_error('VALIDATION_FAILED', 'place_text', 'invalid_format');
    end if;
  end if;
  if p_input ->> 'timezone' is distinct from 'Asia/Riyadh' then
    perform app.raise_api_error('VALIDATION_FAILED', 'timezone', 'invalid_value');
  end if;
  if p_input ? 'note' and p_input ->> 'note' is not null then
    v_note := nullif(app.normalize_text(pg_catalog.replace(p_input ->> 'note', E'\r', '')), '');
    if v_note is not null and pg_catalog.char_length(v_note) > 500 then
      perform app.raise_api_error('VALIDATION_FAILED', 'note', 'too_big');
    end if;
    if v_note is not null
       and v_note ~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
      perform app.raise_api_error('VALIDATION_FAILED', 'note', 'invalid_format');
    end if;
  end if;
  begin
    v_at := (p_input ->> 'scheduled_at')::timestamptz;
  exception when others then
    perform app.raise_api_error('VALIDATION_FAILED', 'scheduled_at', 'invalid_format');
  end;
  if v_at is null then
    perform app.raise_api_error('VALIDATION_FAILED', 'scheduled_at', 'required');
  end if;
  if v_at < v_now + interval '30 minutes' then
    perform app.raise_api_error('VALIDATION_FAILED', 'scheduled_at', 'too_soon');
  end if;
  if v_at > v_now + interval '30 days' then
    perform app.raise_api_error('VALIDATION_FAILED', 'scheduled_at', 'too_late');
  end if;
  if p_input ? 'replaces_id' and p_input ->> 'replaces_id' is not null then
    begin
      v_replaces := (p_input ->> 'replaces_id')::uuid;
    exception when others then
      perform app.raise_api_error('VALIDATION_FAILED', 'replaces_id', 'invalid_format');
    end;
  end if;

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

  -- 4. DEC90, FR42.
  if not app.public_profile_visible(v_other) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  -- BR30/DEC12: task 5.7 checks the block here, under the pair lock.
  if v_listing is not null then
    select l.status = 'active' and app.public_listing_visible(l.id) into v_open
      from public.listing l where l.id = v_listing;
  else
    select app.wanted_status_at(w.status, w.expires_at, v_now) = 'active'
           and app.public_wanted_visible(w.id) into v_open
      from public.wanted_request w where w.id = v_wanted;
  end if;
  if not coalesce(v_open, false) then
    perform app.raise_api_error('CONTEXT_CLOSED');
  end if;

  -- 5. DEC28.
  if v_location is not null and not exists (
    select 1 from public.meeting_point p where p.id = v_location and p.is_active
  ) then
    perform app.raise_api_error('VALIDATION_FAILED', 'location_id', 'not_found');
  end if;

  -- 6. DEC94 d.
  if v_replaces is not null then
    select m.id, m.proposer_id, m.status, m.scheduled_at into v_row
      from public.meetup m
     where m.id = v_replaces and m.conversation_id = p_conversation
       for update;
    if not found
       or app.meetup_status_at(v_row.status, v_row.scheduled_at, v_now) not in ('proposed', 'accepted')
       or v_row.scheduled_at <= v_now then
      perform app.raise_api_error('VALIDATION_FAILED', 'replaces_id', 'invalid_value');
    end if;
    update public.meetup m
       set status = 'cancelled',
           cancelled_at = v_now,
           cancel_reason = case when v_row.proposer_id = v_member then 'by_proposer'
                                else 'by_recipient' end::public.meetup_cancel_reason,
           late_cancel = v_now >= v_row.scheduled_at - interval '1 hour',
           version = m.version + 1
     where m.id = v_replaces;
  end if;

  -- 7. DEC94 e, RL08.
  select pg_catalog.count(*)::integer into v_future
    from public.meetup m
   where m.conversation_id = p_conversation
     and m.status in ('proposed', 'accepted')
     and m.scheduled_at > v_now;
  if v_future >= 4 then
    perform app.raise_api_error('LIMIT_REACHED');
  end if;
  perform app.rate_limit_take('RL08:conversation_hour',
    pg_catalog.sha256(pg_catalog.convert_to(p_conversation::text, 'UTF8')), 10, '1 hour');
  perform app.rate_limit_take('RL08:member_hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 60, '1 hour');

  -- 8. DEC13: the card's number under the conversation's lock.
  update public.conversation c
     set last_seq = c.last_seq + 1,
         last_activity_at = v_now,
         version = c.version + 1
   where c.id = p_conversation
  returning c.last_seq into v_seq;

  insert into public.message (conversation_id, message_seq, sender_id, type, body,
                              client_message_id, created_at)
  values (p_conversation, v_seq, v_member, 'meetup', null, pg_catalog.gen_random_uuid(), v_now)
  returning id into v_message;

  insert into public.meetup (conversation_id, message_id, proposer_id, recipient_id, location_id,
                             place_text, scheduled_at, note, replaces_id, created_at)
  values (p_conversation, v_message, v_member, v_other, v_location, v_place, v_at, v_note,
          v_replaces, v_now)
  returning id into v_id;

  perform app.notify(v_other, 'meetup.proposed', 'conversation', p_conversation,
    'meetup.proposed:' || v_id::text);

  perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object('meetup_id', v_id));
  return query select v_id, true;
end;
$$;
comment on function app.propose_meetup(uuid, uuid, jsonb) is
  'Task 5.6, API059, FR37, FR38, BR14, BR34, DEC44, DEC94, RL08: a party''s meetup proposal card, once per key.';
grant execute on function app.propose_meetup(uuid, uuid, jsonb) to souq_web;

-- 3b. API060 (FR39, FR65, BR34, DEC39, DEC94 c, TC16, TC47). Order:
--  1. app.assert_active_member(), the input, the Idempotency-Key's saved result.
--  2. The meetup of a conversation of the caller (else NOT_FOUND): accept and reject are the
--     recipient's (else FORBIDDEN), cancel is either party's.
--  3. Chapter 07's locks, then the meetup FOR UPDATE at the expected version.
--  4. accept and reject: a proposal before its time (else STATE_CONFLICT); an acceptance also
--     needs the other party not hidden (FORBIDDEN) and the context open (CONTEXT_CLOSED); BR30's
--     place for task 5.7. cancel: allowed even with a block or a hidden party (UC14), while
--     app.meetup_cancellable(), with the caller's reason and the late flag (TC47).
--  5. The notification of DEC94 f.
create function app.decide_meetup(
  p_meetup uuid,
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
  v_route constant text := 'PATCH /api/meetups/{id}';
  v_prior jsonb;
  v_row record;
  v_buyer uuid;
  v_seller uuid;
  v_state record;
  v_open boolean;
begin
  if p_meetup is null or p_key is null or p_expected_version is null
     or p_action is null or p_action not in ('accept', 'reject', 'cancel') then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  v_prior := app.idempotency_claim(v_route, p_key,
    pg_catalog.jsonb_build_object('meetup_id', p_meetup, 'action', p_action,
                                  'expected_version', p_expected_version));
  if v_prior is not null then
    return (v_prior ->> 'meetup_id')::uuid;
  end if;

  select m.id, m.conversation_id, m.proposer_id, m.recipient_id, c.listing_id, c.wanted_id,
         c.buyer_id, c.seller_id
    into v_row
    from public.meetup m
    join public.conversation c on c.id = m.conversation_id
   where m.id = p_meetup
     and rls.is_conversation_participant(c.id);
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if p_action in ('accept', 'reject') and v_member <> v_row.recipient_id then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  v_buyer := v_row.buyer_id;
  v_seller := v_row.seller_id;

  -- 3. Chapter 07.
  perform 1
     from public.account_control a
    where a.user_id in (v_buyer, v_seller)
    order by a.user_id
      for share;
  perform app.lock_pair(v_buyer, v_seller);
  if v_row.listing_id is not null then
    perform 1 from public.listing l where l.id = v_row.listing_id for share;
  else
    perform 1 from public.wanted_request w where w.id = v_row.wanted_id for share;
  end if;
  perform 1 from public.conversation c where c.id = v_row.conversation_id for share;
  select m.status, m.scheduled_at into v_state
    from public.meetup m
   where m.id = p_meetup and m.version = p_expected_version
     for update;
  if not found then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  if p_action in ('accept', 'reject') then
    if v_state.status <> 'proposed' or v_state.scheduled_at <= v_now then
      perform app.raise_api_error('STATE_CONFLICT');
    end if;
    if p_action = 'accept' then
      if not app.public_profile_visible(v_row.proposer_id) then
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
    update public.meetup m
       set status = case p_action when 'accept' then 'accepted' else 'rejected' end::public.meetup_status,
           responded_at = v_now,
           version = m.version + 1
     where m.id = p_meetup;
    if p_action = 'accept' then
      perform app.notify(v_row.proposer_id, 'meetup.accepted', 'conversation',
        v_row.conversation_id, 'meetup.accepted:' || p_meetup::text);
    else
      perform app.notify(v_row.proposer_id, 'meetup.rejected', 'conversation',
        v_row.conversation_id, 'meetup.rejected:' || p_meetup::text);
    end if;
  else
    if not app.meetup_cancellable(v_state.status, v_state.scheduled_at, v_now) then
      perform app.raise_api_error('STATE_CONFLICT');
    end if;
    update public.meetup m
       set status = 'cancelled',
           cancelled_at = v_now,
           cancel_reason = case when v_member = v_row.proposer_id then 'by_proposer'
                                else 'by_recipient' end::public.meetup_cancel_reason,
           late_cancel = v_now >= v_state.scheduled_at - interval '1 hour',
           version = m.version + 1
     where m.id = p_meetup;
    perform app.notify(
      case when v_member = v_row.proposer_id then v_row.recipient_id else v_row.proposer_id end,
      'meetup.cancelled', 'conversation', v_row.conversation_id,
      'meetup.cancelled:' || p_meetup::text);
  end if;

  perform app.idempotency_complete(v_route, p_key,
    pg_catalog.jsonb_build_object('meetup_id', p_meetup));
  return p_meetup;
end;
$$;
comment on function app.decide_meetup(uuid, text, integer, uuid) is
  'Task 5.6, API060, FR39, BR34, DEC94: accepts, rejects or cancels a meetup once.';
grant execute on function app.decide_meetup(uuid, text, integer, uuid) to souq_web;

-- 5. meetup.remind (SEC11, DEC71, DEC94 g): one reminder to both parties two hours before an
-- accepted meeting, only when it was accepted before that point. The dedupe key keeps one per
-- party; the current state is read again at each run.
create function app.meetup_reminders(p_limit integer)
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
    select m.id, m.conversation_id, m.proposer_id, m.recipient_id
      from public.meetup m
     where m.status = 'accepted'
       and m.scheduled_at > v_now
       and m.scheduled_at - interval '2 hours' <= v_now
       and m.responded_at <= m.scheduled_at - interval '2 hours'
       and not exists (
         select 1 from public.notification n
          where n.recipient_id = m.proposer_id
            and n.dedupe_key = 'meetup.reminder:' || m.id::text
       )
     order by m.scheduled_at, m.id
     limit p_limit
  loop
    perform app.notify(v_row.proposer_id, 'meetup.reminder', 'conversation',
      v_row.conversation_id, 'meetup.reminder:' || v_row.id::text);
    perform app.notify(v_row.recipient_id, 'meetup.reminder', 'conversation',
      v_row.conversation_id, 'meetup.reminder:' || v_row.id::text);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.meetup_reminders(integer) is
  'Task 5.6, SEC11, DEC94 g: the two-hour reminders of accepted meetings, once per party (meetup.remind).';
grant execute on function app.meetup_reminders(integer) to souq_worker;

-- 6a. The cards of API054 and API060's answer: the meetups of the given messages (or one meetup)
-- of a conversation the reader is a party of (no row for anyone else), with the state of now
-- (DEC94 b) and the meeting point's labels, active or not.
create function app.conversation_meetups(p_conversation uuid, p_message_ids uuid[])
returns table (
  meetup_id uuid,
  conversation_id uuid,
  message_id uuid,
  proposer_id uuid,
  recipient_id uuid,
  location_id uuid,
  location_key text,
  location_kind text,
  location_label_ar text,
  location_label_en text,
  place_text text,
  scheduled_at timestamptz,
  timezone text,
  note text,
  status text,
  replaces_id uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  late_cancel boolean,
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
  select m.id, m.conversation_id, m.message_id, m.proposer_id, m.recipient_id, m.location_id,
         p.key, p.kind::text, p.label_ar, p.label_en, m.place_text, m.scheduled_at, m.timezone,
         m.note, app.meetup_status_at(m.status, m.scheduled_at, v_now)::text, m.replaces_id,
         m.cancelled_at, m.cancel_reason::text, m.late_cancel, m.version
    from public.meetup m
    left join public.meeting_point p on p.id = m.location_id
   where m.conversation_id = p_conversation
     and m.message_id = any (coalesce(p_message_ids, '{}'::uuid[]))
   order by m.created_at, m.id;
end;
$$;
comment on function app.conversation_meetups(uuid, uuid[]) is
  'Task 5.6, API054, FR37: the meetup cards of a conversation''s messages, for its parties only.';
grant execute on function app.conversation_meetups(uuid, uuid[]) to souq_web;

create function app.meetup_detail(p_meetup uuid)
returns table (
  meetup_id uuid,
  conversation_id uuid,
  message_id uuid,
  proposer_id uuid,
  recipient_id uuid,
  location_id uuid,
  location_key text,
  location_kind text,
  location_label_ar text,
  location_label_en text,
  place_text text,
  scheduled_at timestamptz,
  timezone text,
  note text,
  status text,
  replaces_id uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  late_cancel boolean,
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
  if v_member is null or p_meetup is null then
    return;
  end if;
  return query
  select m.id, m.conversation_id, m.message_id, m.proposer_id, m.recipient_id, m.location_id,
         p.key, p.kind::text, p.label_ar, p.label_en, m.place_text, m.scheduled_at, m.timezone,
         m.note, app.meetup_status_at(m.status, m.scheduled_at, v_now)::text, m.replaces_id,
         m.cancelled_at, m.cancel_reason::text, m.late_cancel, m.version
    from public.meetup m
    left join public.meeting_point p on p.id = m.location_id
   where m.id = p_meetup
     and rls.is_conversation_participant(m.conversation_id);
end;
$$;
comment on function app.meetup_detail(uuid) is
  'Task 5.6, API060: one meetup of a conversation of the reader, or no row.';
grant execute on function app.meetup_detail(uuid) to souq_web;

-- 6b. The conversation rows (API052, API053), as in task 5.5, with:
--  - future_meetup_count: proposed or accepted meetups still ahead (DEC94 e, the capability);
--  - last_message_type: the inbox shows «اقتراح لقاء» for a meetup card (DEC94 l), without its
--    place or time.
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
  has_pending_offer boolean,
  last_message_type text,
  future_meetup_count integer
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
                    and p.expires_at > app.app_now()),
         lm.type::text,
         (select pg_catalog.count(*)::integer
            from public.meetup e
           where e.conversation_id = c.id
             and e.status in ('proposed', 'accepted')
             and e.scheduled_at > app.app_now())
    from public.conversation c
    join public.conversation_member m on m.conversation_id = c.id and m.user_id = p_member
    join public.profile o
      on o.id = case when c.buyer_id = p_member then c.seller_id else c.buyer_id end
    left join public.college g on g.id = o.college_id
    left join public.listing l on l.id = c.listing_id
    left join public.wanted_request w on w.id = c.wanted_id
    left join lateral (
      select x.id, x.body, x.sender_id, x.type
        from public.message x
       where x.conversation_id = c.id
       order by x.message_seq desc
       limit 1
    ) lm on true
    cross join lateral (select app.public_profile_visible(o.id) as visible) v
   where c.id = any (p_ids)
$$;
comment on function app.conversation_rows(uuid, uuid[]) is
  'Task 5.2 to 5.6, DEC11, DEC89, DEC90, DEC91, DEC93, DEC94, BR31, BR33: the summary columns of the member''s conversations.';

-- API052 (FR30, DEC89 to DEC94), as in task 5.5 with last_message_type.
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
  last_message_offer_amount integer,
  last_message_type text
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
         r.last_message_mine, r.last_message_image_count, r.last_message_offer_amount,
         r.last_message_type
    from app.conversation_rows(v_member, coalesce(v_ids, '{}'::uuid[])) r
   order by r.last_activity_at desc, r.conversation_id desc;
end;
$$;
comment on function app.my_conversations(text, text, uuid, integer) is
  'Task 5.2 to 5.6, API052, FR30, DEC89 to DEC94: the session member''s inbox, latest activity first.';
grant execute on function app.my_conversations(text, text, uuid, integer) to souq_web;

-- API053 (FR28, FR32, DEC11, TC12), as in task 5.5 with future_meetup_count (DEC94 e).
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
  future_meetup_count integer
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
         r.future_meetup_count
    from app.conversation_rows(v_member, array[p_id]) r;
end;
$$;
comment on function app.conversation_detail(uuid) is
  'Task 5.1, 5.5 and 5.6, API053, FR28, DEC11, BR33, DEC94: one conversation of the session member, or no row.';
grant execute on function app.conversation_detail(uuid) to souq_web;
