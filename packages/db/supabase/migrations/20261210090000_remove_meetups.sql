-- Task m1 item a (plan/task-m1.md, DEC96): meetups and meeting points leave Phase 1. DEC96 cancels
-- DEC28, DEC44 and DEC94, the meetup part of DEC39, DEC49 (email group meetups) and BR10, the
-- location filter of FR10, the meetup proposal use case and TC47; API059 and API060 move to
-- x-phase1-excluded. There is no production data (DEC62), so this is one clean contract step:
--  1. The meetup data: notifications of meetup.* or context meetup (and their email jobs),
--     public.meetup, the meetup card messages (gaps in message_seq are allowed: order never
--     assumes consecutive numbers), and the queued meetup.expire and meetup.remind jobs.
--  2. Every function that stays, from its latest definition, without meetups and without
--     location_id (the return type changes for the read functions: drop, create, grant again).
--  3. The meetup functions, triggers and table, listing.location_id, wanted_request.location_id,
--     notification_preference.meetups, the meetup.* notification events, the email group
--     'meetups', public.meeting_point and app.active_meeting_points() (API030's meeting points).
--  4. public.message_type and public.notification_context_type rebuilt without 'meetup' (Postgres
--     cannot drop an enum value), then the types meetup_status, meetup_cancel_reason and
--     meeting_point_kind dropped.
-- Kept on purpose: colleges, categories, last_message_type in the inbox (general), RL08 (offers
-- only now) and the Asia/Riyadh display of times.

-- 1. The meetup data.
delete from app.job j
 where j.kind in ('meetup.expire', 'meetup.remind')
    or (j.kind = 'email.send'
        and (j.payload ->> 'notification_id') in (
          select n.id::text
            from public.notification n
           where n.event_type like 'meetup.%' or n.context_type = 'meetup'));
delete from public.notification n
 where n.event_type like 'meetup.%' or n.context_type = 'meetup';
delete from app.idempotency_record r where r.route like '%meetup%';
delete from public.meetup;
delete from public.message m where m.type = 'meetup';

-- 2. The functions that stay.

-- 2a. Task 5.5, BR41: a listing's price, negotiability or closure cancels its pending offers.
create or replace function app.listing_offer_effects()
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
  'Task 5.5, BR41, DEC96: a listing''s price, negotiability or closure cancels its pending offers.';

-- 2b. Task 5.5, DEC46, BR41: a request's budget or closure cancels its pending offers.
create or replace function app.wanted_offer_effects()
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
  'Task 5.5, DEC46, BR41, DEC96: a request''s budget or closure cancels its pending offers.';

-- 2c. DEC39: the pending offers of an account (deals come with task 6.1). Internal, no grant.
create or replace function app.cancel_pending_for_account(p_user_id uuid, p_reason text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_ids uuid[];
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
  return v_count;
end;
$$;
comment on function app.cancel_pending_for_account(uuid, text) is
  'DEC39, DEC96: cancels the pending deals and offers of an account (offers 5.5; deals 6.1).';

-- 2d. Task 5.7, API062: a block cancels the pair's pending offers (no meetups since DEC96).
create or replace function app.block_member(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_offers uuid[];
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

  perform app.pair_context_changed(v_member, p_user);
end;
$$;
comment on function app.block_member(uuid) is
  'Task 5.7, API062, FR44, BR30, DEC12, DEC39, DEC95, DEC96: blocks a member the caller has a conversation with.';

-- 2e. Task 5.7, BR30, DEC12: the block trigger without its meetup branch.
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
  elsif tg_table_name = 'offer' then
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
  'Task 5.7, BR30, DEC12: BLOCKED for new communication between a blocked pair.';

-- 2f. The conversation rows without future_meetup_count (internal, no grant).
drop function app.conversation_detail(uuid);
drop function app.conversation_rows(uuid, uuid[]);
create function app.conversation_rows(p_member uuid, p_ids uuid[])
returns table (
  conversation_id uuid, role text, context_type text, context_id uuid, title text,
  price_minor integer, is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid,
  thumbnail_ready boolean, context_status text, context_available boolean,
  current_price_minor integer, current_is_negotiable boolean, current_budget_minor integer,
  other_id uuid, other_display_name text, other_visible boolean, other_college_id uuid,
  other_college_key text, other_college_label_ar text, other_college_label_en text,
  other_joined_at timestamptz, other_avatar_media_id uuid, last_seq bigint,
  my_last_read_seq bigint, unread_count integer, last_activity_at timestamptz, activity_key text,
  last_message_preview text, last_message_mine boolean, last_message_image_count integer,
  last_message_offer_amount integer, has_pending_offer boolean, last_message_type text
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
         lm.type::text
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
  'Task 5.2 to 5.5, DEC11, DEC89, DEC90, DEC91, DEC93, DEC96, BR31, BR33: the summary columns of the member''s conversations.';

-- 2g. API053 without future_meetup_count.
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
  has_pending_offer boolean, blocked boolean, blocked_by_me boolean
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
         app.pair_blocked(v_member, r.other_id),
         exists (select 1 from public.block b
                  where b.blocker_id = v_member and b.blocked_id = r.other_id)
    from app.conversation_rows(v_member, array[p_id]) r;
end;
$$;
comment on function app.conversation_detail(uuid) is
  'Task 5.1 to 5.7, API053, FR28, DEC11, BR33, DEC95, DEC96: one conversation of the session member, or no row.';
grant execute on function app.conversation_detail(uuid) to souq_web;

-- 2h. API034 without location_id.
create or replace function app.publish_listing(p_key uuid, p_input jsonb)
returns table (listing_id uuid, created boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_route constant text := 'POST /api/listings';
  v_prior jsonb;
  v_key_hash bytea;
  v_active bigint;
  v_title text;
  v_description text;
  v_category uuid;
  v_condition public.item_condition;
  v_price integer;
  v_negotiable boolean;
  v_media uuid[];
  v_count integer;
  v_row record;
  v_id uuid;
  v_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  -- 2. Structure (ListingInput, additionalProperties false).
  if p_key is null or p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object'
    or exists (
      select 1 from pg_catalog.jsonb_object_keys(p_input) k
       where k not in ('title', 'description', 'category_id', 'condition',
                       'price_minor', 'is_negotiable', 'media_ids')
    )
    or pg_catalog.jsonb_typeof(p_input -> 'title') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_input -> 'description') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_input -> 'category_id') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_input -> 'condition') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_input -> 'price_minor') is distinct from 'number'
    or pg_catalog.jsonb_typeof(p_input -> 'is_negotiable') is distinct from 'boolean'
    or pg_catalog.jsonb_typeof(p_input -> 'media_ids') is distinct from 'array' then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if (p_input ->> 'price_minor')::numeric <> pg_catalog.trunc((p_input ->> 'price_minor')::numeric)
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_input -> 'media_ids') e
       where pg_catalog.jsonb_typeof(e) <> 'string'
    ) then
    perform app.raise_api_error('BAD_REQUEST');
  end if;

  -- 3. FR22: a logical retry returns the same listing.
  v_prior := app.idempotency_claim(v_route, p_key, p_input);
  if v_prior is not null then
    return query select (v_prior ->> 'listing_id')::uuid, false;
    return;
  end if;

  -- 4. RL05 (success quotas, rolled back with a failed attempt).
  v_key_hash := pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8'));
  perform app.rate_limit_take('RL05:hour', v_key_hash, 5, '1 hour');
  perform app.rate_limit_take('RL05:day', v_key_hash, 20, '1 day');

  -- 5. RL05: at most 200 active listings, counted under the seller's lock.
  perform 1 from public.profile p where p.id = v_member for no key update;
  select pg_catalog.count(*) into v_active
    from public.listing l
   where l.seller_id = v_member and l.status = 'active';
  if v_active >= 200 then
    perform app.raise_api_error('LIMIT_REACHED');
  end if;

  -- 6. The fields, in the wizard's order, with the rules of @souq/domain (listing.ts).
  v_title := app.normalize_text(p_input ->> 'title');
  if v_title = '' then
    perform app.raise_api_error('VALIDATION_FAILED', 'title', 'required');
  elsif v_title ~ U&'[!0001-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
    perform app.raise_api_error('VALIDATION_FAILED', 'title', 'invalid_format');
  elsif pg_catalog.char_length(v_title) < 5 then
    perform app.raise_api_error('VALIDATION_FAILED', 'title', 'too_small');
  elsif pg_catalog.char_length(v_title) > 100 then
    perform app.raise_api_error('VALIDATION_FAILED', 'title', 'too_big');
  end if;

  if (p_input ->> 'category_id') !~ v_uuid then
    perform app.raise_api_error('VALIDATION_FAILED', 'category_id', 'invalid_format');
  end if;
  v_category := (p_input ->> 'category_id')::uuid;
  if not exists (select 1 from public.category c where c.id = v_category and c.is_active) then
    perform app.raise_api_error('VALIDATION_FAILED', 'category_id', 'unavailable');
  end if;

  if (p_input ->> 'condition') not in ('new_boxed', 'like_new', 'good', 'fair', 'used') then
    perform app.raise_api_error('VALIDATION_FAILED', 'condition', 'invalid_value');
  end if;
  v_condition := (p_input ->> 'condition')::public.item_condition;

  v_description := app.normalize_text(
    pg_catalog.replace(pg_catalog.replace(p_input ->> 'description', E'\r\n', E'\n'), E'\r', E'\n')
  );
  if v_description = '' then
    perform app.raise_api_error('VALIDATION_FAILED', 'description', 'required');
  elsif v_description ~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
    perform app.raise_api_error('VALIDATION_FAILED', 'description', 'invalid_format');
  elsif pg_catalog.char_length(v_description) < 10 then
    perform app.raise_api_error('VALIDATION_FAILED', 'description', 'too_small');
  elsif pg_catalog.char_length(v_description) > 2000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'description', 'too_big');
  end if;

  if (p_input ->> 'price_minor')::numeric < 0 then
    perform app.raise_api_error('VALIDATION_FAILED', 'price_minor', 'too_small');
  elsif (p_input ->> 'price_minor')::numeric > 5000000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'price_minor', 'too_big');
  end if;
  v_price := (p_input ->> 'price_minor')::integer;
  v_negotiable := (p_input ->> 'is_negotiable')::boolean;
  if v_price = 0 and v_negotiable then
    perform app.raise_api_error('VALIDATION_FAILED', 'is_negotiable', 'not_allowed');
  end if;

  -- 7. The images (BR06, DEC08, TC07).
  v_count := pg_catalog.jsonb_array_length(p_input -> 'media_ids');
  if v_count < 1 then
    perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'too_small');
  elsif v_count > 10 then
    perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'too_big');
  end if;
  for v_index in 0 .. v_count - 1 loop
    if (p_input -> 'media_ids' ->> v_index) !~ v_uuid then
      perform app.raise_api_error('VALIDATION_FAILED', 'media_ids.' || v_index, 'invalid_format');
    end if;
  end loop;
  select pg_catalog.array_agg((e.value)::uuid order by e.ordinality)
    into v_media
    from pg_catalog.jsonb_array_elements_text(p_input -> 'media_ids') with ordinality e(value, ordinality);
  if (select pg_catalog.count(distinct x) from pg_catalog.unnest(v_media) x) <> v_count then
    perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'duplicate');
  end if;

  perform 1 from public.media_asset a where a.id = any (v_media) order by a.id for update;
  for v_index in 1 .. v_count loop
    select a.owner_id, a.purpose, a.status, a.expires_at,
           exists (select 1 from public.listing_image i where i.media_id = a.id) as attached
      into v_row
      from public.media_asset a
     where a.id = v_media[v_index];
    if not found
      or v_row.owner_id <> v_member
      or v_row.purpose <> 'listing'
      or v_row.attached
      or v_row.expires_at is null
      or v_row.status in ('rejected', 'deleted')
      or v_row.expires_at <= v_now then
      perform app.raise_api_error('MEDIA_INVALID', 'media_ids.' || (v_index - 1), 'invalid');
    elsif v_row.status <> 'ready' then
      perform app.raise_api_error('MEDIA_NOT_READY', 'media_ids.' || (v_index - 1), 'not_ready');
    end if;
  end loop;

  -- 8. The listing, its images, the public copies queued.
  insert into public.listing
    (seller_id, category_id, title, description, condition, price_minor,
     is_negotiable, created_at, updated_at)
  values
    (v_member, v_category, v_title, v_description, v_condition, v_price,
     v_negotiable, v_now, v_now)
  returning id into v_id;

  insert into public.listing_image (listing_id, media_id, position, created_at)
  select v_id, m.media_id, m.ordinality::smallint, v_now
    from pg_catalog.unnest(v_media) with ordinality m(media_id, ordinality);

  update public.media_asset a
     set expires_at = null,
         version = a.version + 1,
         updated_at = v_now
   where a.id = any (v_media);

  perform app.enqueue_job(
    'media.publish',
    pg_catalog.jsonb_build_object('listing_id', v_id),
    'media.publish:' || v_id::text
  );

  perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object('listing_id', v_id));
  return query select v_id, true;
end;
$$;
comment on function app.publish_listing(uuid, jsonb) is
  'Task 4.2, API034, FR22, RL05, DEC96: publishes one listing with its ready images, once per key.';

-- 2i. API035 without location_id.
create or replace function app.update_listing(p_id uuid, p_expected_version integer, p_patch jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_row record;
  v_title text;
  v_description text;
  v_category uuid;
  v_condition public.item_condition;
  v_price integer;
  v_negotiable boolean;
  v_old_media uuid[];
  v_media uuid[];
  v_detached uuid[];
  v_added uuid[];
  v_media_changed boolean := false;
  v_changed boolean;
  v_count integer;
  v_asset record;
  v_version integer;
  v_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  -- 2. Structure (ListingPatch without expected_version, additionalProperties false).
  if p_id is null or p_expected_version is null or p_expected_version < 1
    or p_patch is null or pg_catalog.jsonb_typeof(p_patch) <> 'object'
    or exists (
      select 1 from pg_catalog.jsonb_object_keys(p_patch) k
       where k not in ('title', 'description', 'category_id', 'condition',
                       'price_minor', 'is_negotiable', 'media_ids')
    )
    or (p_patch ? 'title' and pg_catalog.jsonb_typeof(p_patch -> 'title') <> 'string')
    or (p_patch ? 'description' and pg_catalog.jsonb_typeof(p_patch -> 'description') <> 'string')
    or (p_patch ? 'category_id' and pg_catalog.jsonb_typeof(p_patch -> 'category_id') <> 'string')
    or (p_patch ? 'condition' and pg_catalog.jsonb_typeof(p_patch -> 'condition') <> 'string')
    or (p_patch ? 'price_minor' and pg_catalog.jsonb_typeof(p_patch -> 'price_minor') <> 'number')
    or (p_patch ? 'is_negotiable' and pg_catalog.jsonb_typeof(p_patch -> 'is_negotiable') <> 'boolean')
    or (p_patch ? 'media_ids' and pg_catalog.jsonb_typeof(p_patch -> 'media_ids') <> 'array') then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if (p_patch ? 'price_minor'
      and (p_patch ->> 'price_minor')::numeric <> pg_catalog.trunc((p_patch ->> 'price_minor')::numeric))
    or (p_patch ? 'media_ids' and exists (
      select 1 from pg_catalog.jsonb_array_elements(p_patch -> 'media_ids') e
       where pg_catalog.jsonb_typeof(e) <> 'string'
    )) then
    perform app.raise_api_error('BAD_REQUEST');
  end if;

  -- 3. The listing, under its lock.
  select l.seller_id, l.status, l.moderation_hidden_at, l.version, l.title, l.description,
         l.category_id, l.condition, l.price_minor, l.is_negotiable
    into v_row
    from public.listing l
   where l.id = p_id
     for update;
  if not found or v_row.seller_id <> v_member then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_row.moderation_hidden_at is not null then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  if v_row.status <> 'active' or v_row.version <> p_expected_version then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  -- 4. The fields, in the order of the form, with the rules of @souq/domain (listing.ts).
  v_title := v_row.title;
  if p_patch ? 'title' then
    v_title := app.normalize_text(p_patch ->> 'title');
    if v_title = '' then
      perform app.raise_api_error('VALIDATION_FAILED', 'title', 'required');
    elsif v_title ~ U&'[!0001-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
      perform app.raise_api_error('VALIDATION_FAILED', 'title', 'invalid_format');
    elsif pg_catalog.char_length(v_title) < 5 then
      perform app.raise_api_error('VALIDATION_FAILED', 'title', 'too_small');
    elsif pg_catalog.char_length(v_title) > 100 then
      perform app.raise_api_error('VALIDATION_FAILED', 'title', 'too_big');
    end if;
  end if;

  v_category := v_row.category_id;
  if p_patch ? 'category_id' then
    if (p_patch ->> 'category_id') !~ v_uuid then
      perform app.raise_api_error('VALIDATION_FAILED', 'category_id', 'invalid_format');
    end if;
    v_category := (p_patch ->> 'category_id')::uuid;
    if v_category is distinct from v_row.category_id
      and not exists (select 1 from public.category c where c.id = v_category and c.is_active) then
      perform app.raise_api_error('VALIDATION_FAILED', 'category_id', 'unavailable');
    end if;
  end if;

  v_condition := v_row.condition;
  if p_patch ? 'condition' then
    if (p_patch ->> 'condition') not in ('new_boxed', 'like_new', 'good', 'fair', 'used') then
      perform app.raise_api_error('VALIDATION_FAILED', 'condition', 'invalid_value');
    end if;
    v_condition := (p_patch ->> 'condition')::public.item_condition;
  end if;

  v_description := v_row.description;
  if p_patch ? 'description' then
    v_description := app.normalize_text(
      pg_catalog.replace(pg_catalog.replace(p_patch ->> 'description', E'\r\n', E'\n'), E'\r', E'\n')
    );
    if v_description = '' then
      perform app.raise_api_error('VALIDATION_FAILED', 'description', 'required');
    elsif v_description ~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
      perform app.raise_api_error('VALIDATION_FAILED', 'description', 'invalid_format');
    elsif pg_catalog.char_length(v_description) < 10 then
      perform app.raise_api_error('VALIDATION_FAILED', 'description', 'too_small');
    elsif pg_catalog.char_length(v_description) > 2000 then
      perform app.raise_api_error('VALIDATION_FAILED', 'description', 'too_big');
    end if;
  end if;

  v_price := v_row.price_minor;
  if p_patch ? 'price_minor' then
    if (p_patch ->> 'price_minor')::numeric < 0 then
      perform app.raise_api_error('VALIDATION_FAILED', 'price_minor', 'too_small');
    elsif (p_patch ->> 'price_minor')::numeric > 5000000 then
      perform app.raise_api_error('VALIDATION_FAILED', 'price_minor', 'too_big');
    end if;
    v_price := (p_patch ->> 'price_minor')::integer;
  end if;
  v_negotiable := v_row.is_negotiable;
  if p_patch ? 'is_negotiable' then
    v_negotiable := (p_patch ->> 'is_negotiable')::boolean;
  end if;
  if v_price = 0 and v_negotiable then
    perform app.raise_api_error('VALIDATION_FAILED', 'is_negotiable', 'not_allowed');
  end if;

  -- 5. The images (BR06, DEC08, TC07).
  select coalesce(pg_catalog.array_agg(i.media_id order by i.position), '{}'::uuid[])
    into v_old_media
    from public.listing_image i
   where i.listing_id = p_id;
  v_media := v_old_media;
  if p_patch ? 'media_ids' then
    v_count := pg_catalog.jsonb_array_length(p_patch -> 'media_ids');
    if v_count < 1 then
      perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'too_small');
    elsif v_count > 10 then
      perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'too_big');
    end if;
    for v_index in 0 .. v_count - 1 loop
      if (p_patch -> 'media_ids' ->> v_index) !~ v_uuid then
        perform app.raise_api_error('VALIDATION_FAILED', 'media_ids.' || v_index, 'invalid_format');
      end if;
    end loop;
    select pg_catalog.array_agg((e.value)::uuid order by e.ordinality)
      into v_media
      from pg_catalog.jsonb_array_elements_text(p_patch -> 'media_ids') with ordinality e(value, ordinality);
    if (select pg_catalog.count(distinct x) from pg_catalog.unnest(v_media) x) <> v_count then
      perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'duplicate');
    end if;

    perform 1 from public.media_asset a
     where a.id = any (v_media || v_old_media)
     order by a.id
       for update;
    for v_index in 1 .. v_count loop
      if v_media[v_index] = any (v_old_media) then
        continue;
      end if;
      select a.owner_id, a.purpose, a.status, a.expires_at,
             exists (select 1 from public.listing_image i where i.media_id = a.id) as attached
        into v_asset
        from public.media_asset a
       where a.id = v_media[v_index];
      if not found
        or v_asset.owner_id <> v_member
        or v_asset.purpose <> 'listing'
        or v_asset.attached
        or v_asset.expires_at is null
        or v_asset.status in ('rejected', 'deleted')
        or v_asset.expires_at <= v_now then
        perform app.raise_api_error('MEDIA_INVALID', 'media_ids.' || (v_index - 1), 'invalid');
      elsif v_asset.status <> 'ready' then
        perform app.raise_api_error('MEDIA_NOT_READY', 'media_ids.' || (v_index - 1), 'not_ready');
      end if;
    end loop;
    v_media_changed := v_media is distinct from v_old_media;
  end if;

  -- 6. Nothing changed.
  v_changed := v_media_changed
    or v_title is distinct from v_row.title
    or v_description is distinct from v_row.description
    or v_category is distinct from v_row.category_id
    or v_condition is distinct from v_row.condition
    or v_price is distinct from v_row.price_minor
    or v_negotiable is distinct from v_row.is_negotiable;
  if not v_changed then
    return v_row.version;
  end if;

  -- 7. DEC85 (a success quota, rolled back with a failed attempt).
  perform app.rate_limit_take(
    'DEC85:hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')),
    30,
    '1 hour'
  );

  -- 8. The listing (BR41: the trigger app.listing_offer_effects() cancels the pending offers when
  -- the price or negotiability changes), then its images.
  update public.listing l
     set title = v_title,
         description = v_description,
         category_id = v_category,
         condition = v_condition,
         price_minor = v_price,
         is_negotiable = v_negotiable,
         version = l.version + 1,
         updated_at = v_now
   where l.id = p_id
  returning l.version into v_version;

  if v_media_changed then
    select coalesce(pg_catalog.array_agg(x), '{}'::uuid[]) into v_detached
      from pg_catalog.unnest(v_old_media) x
     where x <> all (v_media);
    select coalesce(pg_catalog.array_agg(x), '{}'::uuid[]) into v_added
      from pg_catalog.unnest(v_media) x
     where x <> all (v_old_media);

    delete from public.listing_image i where i.listing_id = p_id;
    insert into public.listing_image (listing_id, media_id, position, created_at)
    select p_id, m.media_id, m.ordinality::smallint, v_now
      from pg_catalog.unnest(v_media) with ordinality m(media_id, ordinality);

    update public.media_asset a
       set expires_at = null, version = a.version + 1, updated_at = v_now
     where a.id = any (v_added);
    update public.media_asset a
       set expires_at = v_now + interval '24 hours', version = a.version + 1, updated_at = v_now
     where a.id = any (v_detached);

    perform app.enqueue_job(
      'media.publish',
      pg_catalog.jsonb_build_object('listing_id', p_id, 'detached_media_ids', pg_catalog.to_jsonb(v_detached)),
      'media.publish:' || p_id::text || ':' || v_version::text
    );
  end if;

  return v_version;
end;
$$;
comment on function app.update_listing(uuid, integer, jsonb) is
  'Task 4.4, API035, DEC85, DEC96: edits an active, visible listing of the session member, with expected_version.';

-- 2j. API034 to API036: the owner's listing without location.
drop function app.owner_listing(uuid);
create function app.owner_listing(p_id uuid)
returns table (
  listing_id uuid, title text, description text, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  condition public.item_condition, price_minor integer, is_negotiable boolean,
  status public.listing_status, previous_status public.listing_status,
  archive_reason public.archive_reason, sold_at timestamptz, archived_at timestamptz,
  restorable_until timestamptz, moderation_hidden boolean, version integer,
  created_at timestamptz, updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  return query
  select l.id, l.title, l.description,
         c.id, c.key, c.label_ar, c.label_en,
         l.condition, l.price_minor, l.is_negotiable, l.status, l.previous_status,
         l.archive_reason, l.sold_at, l.archived_at,
         app.listing_restorable_until(l.status, l.previous_status, l.archive_reason, l.archived_at),
         l.moderation_hidden_at is not null,
         l.version, l.created_at, l.updated_at
    from public.listing l
    join public.category c on c.id = l.category_id
   where l.id = p_id
     and l.seller_id = v_member;
end;
$$;
comment on function app.owner_listing(uuid) is
  'Tasks 4.2 and 4.4, API034 to API036, DEC96: the session member''s own listing (OwnerListing), or no row.';
grant execute on function app.owner_listing(uuid) to souq_web;

-- 2k. API033 without location.
drop function app.my_listings(public.listing_status, text, uuid, integer);
create function app.my_listings(
  p_status public.listing_status, p_after_key text, p_after_id uuid, p_limit integer
)
returns table (
  listing_id uuid, title text, description text, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  condition public.item_condition, price_minor integer, is_negotiable boolean,
  status public.listing_status, previous_status public.listing_status,
  archive_reason public.archive_reason, sold_at timestamptz, archived_at timestamptz,
  restorable_until timestamptz, moderation_hidden boolean, version integer,
  created_at timestamptz, updated_at timestamptz, sort_key text, image_ids uuid[],
  image_public_ready boolean[]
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
  if p_status is null then
    perform app.raise_api_error('BAD_REQUEST', 'status', 'required');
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
  select l.id, l.title, l.description,
         c.id, c.key, c.label_ar, c.label_en,
         l.condition, l.price_minor, l.is_negotiable, l.status, l.previous_status,
         l.archive_reason, l.sold_at, l.archived_at,
         app.listing_restorable_until(l.status, l.previous_status, l.archive_reason, l.archived_at),
         l.moderation_hidden_at is not null,
         l.version, l.created_at, l.updated_at,
         t.at::text,
         img.ids, img.ready
    from public.listing l
    join public.category c on c.id = l.category_id
    cross join lateral (
      select case l.status
               when 'active' then l.created_at
               when 'sold' then l.sold_at
               else l.archived_at
             end as at
    ) t
    cross join lateral (
      select pg_catalog.array_agg(i.media_id order by i.position) as ids,
             pg_catalog.array_agg(
               (select pg_catalog.count(*)
                  from public.media_derivative d
                 where d.media_id = i.media_id
                   and d.visibility = 'public'
                   and d.deleted_at is null
                   and d.variant in ('w150', 'w600', 'w1200')) = 3
               order by i.position) as ready
        from public.listing_image i
       where i.listing_id = l.id
    ) img
   where l.seller_id = v_member
     and l.status = p_status
     and (p_after_id is null or (t.at, l.id) < (v_after, p_after_id))
   order by t.at desc, l.id desc
   limit p_limit;
end;
$$;
comment on function app.my_listings(public.listing_status, text, uuid, integer) is
  'Task 4.4, API033, DEC96: one status tab of the session member''s own listings, newest first.';
grant execute on function app.my_listings(public.listing_status, text, uuid, integer) to souq_web;

-- 2l. API031 without the location filter (DEC96: FR10 keeps category, condition and the query).
-- A call into pg_trgm loads its library first, so the function's SET of
-- pg_trgm.word_similarity_threshold (DEC84) names a known parameter.
select extensions.similarity('a', 'a');
drop function app.market_listings(
  text, public.category_key, public.item_condition, uuid, text, smallint, text, uuid, integer
);
create function app.market_listings(
  p_query text, p_category public.category_key, p_condition public.item_condition, p_sort text,
  p_after_tier smallint, p_after_value text, p_after_id uuid, p_limit integer
)
returns table (
  listing_id uuid, title text, price_minor integer, is_negotiable boolean,
  condition public.item_condition, category_id uuid, category_key public.category_key,
  category_label_ar text, category_label_en text, status public.listing_status,
  seller_student_badge boolean, created_at timestamptz, created_key text, primary_media_id uuid,
  primary_public_ready boolean, match_tier smallint
)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan'
set pg_trgm.word_similarity_threshold = '0.5'
as $$
declare
  v_query text := nullif(app.search_normalize(coalesce(p_query, '')), '');
  v_sort text := coalesce(p_sort, 'newest');
  v_category uuid;
  v_patterns text[];
  v_longest text;
  v_compact text;
  v_after_created timestamptz;
  v_after_price integer;
begin
  if v_query is not null and pg_catalog.char_length(v_query) > 100 then
    perform app.raise_api_error('BAD_REQUEST', 'q', 'too_big');
  end if;
  if v_sort not in ('newest', 'price_asc', 'price_desc') then
    perform app.raise_api_error('BAD_REQUEST', 'sort', 'invalid_value');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'limit', 'out_of_range');
  end if;
  if p_category is not null then
    select c.id into v_category from public.category c where c.key = p_category;
  end if;
  if (p_after_id is null) <> (p_after_tier is null) or (p_after_id is null) <> (p_after_value is null) then
    perform app.raise_api_error('INVALID_CURSOR');
  end if;
  if p_after_id is not null then
    begin
      if v_sort = 'newest' then
        v_after_created := p_after_value::timestamptz;
      else
        v_after_price := p_after_value::integer;
      end if;
    exception when others then
      perform app.raise_api_error('INVALID_CURSOR');
    end;
  end if;

  if v_query is not null then
    -- LIKE patterns: the words with \ % _ escaped (the default LIKE escape is a backslash).
    select pg_catalog.array_agg(
             '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(w.word, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%'
             order by w.ord),
           (pg_catalog.array_agg(
             '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(w.word, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%'
             order by pg_catalog.char_length(w.word) desc, w.ord))[1]
      into v_patterns, v_longest
      from pg_catalog.unnest(pg_catalog.string_to_array(v_query, ' ')) with ordinality as w(word, ord);
    v_compact := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
                   pg_catalog.replace(v_query, ' ', ''), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  end if;

  return query
  select l.id, l.title, l.price_minor, l.is_negotiable, l.condition,
         c.id, c.key, c.label_ar, c.label_en,
         l.status,
         false,
         l.created_at, l.created_at::text,
         pi.media_id,
         coalesce((select pg_catalog.count(*)
                     from public.media_derivative d
                    where d.media_id = pi.media_id
                      and d.visibility = 'public'
                      and d.deleted_at is null
                      and d.variant in ('w150', 'w600', 'w1200')) = 3, false),
         t.tier
    from public.listing l
    join public.profile p on p.id = l.seller_id
    join public.category c on c.id = l.category_id
    left join public.listing_image pi on pi.listing_id = l.id and pi.position = 1
    cross join lateral (
      select (case
                when v_query is null then 1
                when l.search_text like all (v_patterns)
                  or pg_catalog.replace(l.search_text, ' ', '') like v_compact then 1
                else 2
              end)::smallint as tier
    ) t
   where l.status = 'active'
     and l.moderation_hidden_at is null
     and not p.hidden_from_public
     and p.deleted_at is null
     and (v_category is null or l.category_id = v_category)
     and (p_condition is null or l.condition = p_condition)
     and (v_query is null or (
           (l.search_text like v_longest
             or pg_catalog.replace(l.search_text, ' ', '') like v_compact
             or v_query operator(extensions.<%) l.search_text)
           and (l.search_text like all (v_patterns)
             or pg_catalog.replace(l.search_text, ' ', '') like v_compact
             or v_query operator(extensions.<%) l.search_text)))
     and (p_after_id is null
       or t.tier > p_after_tier
       or (t.tier = p_after_tier and (
             (v_sort = 'newest' and (l.created_at, l.id) < (v_after_created, p_after_id))
          or (v_sort = 'price_asc' and (l.price_minor, l.id) > (v_after_price, p_after_id))
          or (v_sort = 'price_desc' and (l.price_minor, l.id) < (v_after_price, p_after_id)))))
   order by t.tier,
            case when v_sort = 'newest' then l.created_at end desc,
            case when v_sort = 'price_asc' then l.price_minor end,
            case when v_sort = 'price_desc' then l.price_minor end desc,
            case when v_sort = 'price_asc' then l.id end,
            case when v_sort <> 'price_asc' then l.id end desc
   limit p_limit;
end;
$$;
comment on function app.market_listings(
  text, public.category_key, public.item_condition, text, smallint, text, uuid, integer
) is 'Task 4.3, API031, DEC84, DEC96: public market cards with match tier, filters and keyset order.';
grant execute on function app.market_listings(
  text, public.category_key, public.item_condition, text, smallint, text, uuid, integer
) to souq_web;

-- 2m. API032 without location.
drop function app.public_listing(uuid);
create function app.public_listing(p_id uuid)
returns table (
  listing_id uuid, title text, description text, price_minor integer, is_negotiable boolean,
  condition public.item_condition, category_id uuid, category_key public.category_key,
  category_label_ar text, category_label_en text, status public.listing_status,
  sold_at timestamptz, created_at timestamptz, seller_id uuid, seller_display_name text,
  seller_college_id uuid, seller_college_key text, seller_college_label_ar text,
  seller_college_label_en text, seller_joined_at timestamptz, seller_avatar_media_id uuid,
  seller_student_badge boolean, seller_rating_count integer, can_contact boolean,
  can_offer boolean, disabled_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_viewer uuid;
  v_restricted boolean;
begin
  if not app.public_listing_visible(p_id) then
    return;
  end if;
  select v.viewer_id, v.restricted into v_viewer, v_restricted from app.public_viewer() v;

  return query
  select l.id, l.title, l.description, l.price_minor, l.is_negotiable, l.condition,
         c.id, c.key, c.label_ar, c.label_en,
         l.status, l.sold_at, l.created_at,
         p.id, p.display_name,
         g.id, g.key, g.label_ar, g.label_en,
         p.joined_at, app.public_avatar(p.id), false, 0,
         a.contact,
         a.contact and l.price_minor > 0 and l.is_negotiable,
         case
           when v_viewer is null then 'sign_in_required'
           when v_viewer = l.seller_id then 'own_content'
           when v_restricted then 'account_restricted'
           when l.status = 'sold' then 'context_closed'
           when l.price_minor = 0 then 'free_item'
           when not l.is_negotiable then 'not_negotiable'
         end
    from public.listing l
    join public.profile p on p.id = l.seller_id
    join public.category c on c.id = l.category_id
    left join public.college g on g.id = p.college_id
    cross join lateral (
      select v_viewer is not null
             and v_viewer <> l.seller_id
             and not v_restricted
             and l.status = 'active' as contact
    ) a
   where l.id = p_id;
end;
$$;
comment on function app.public_listing(uuid) is
  'Tasks 4.3 and 4.7, API032, DEC96: a public listing, its seller and the reader''s capabilities, or no row.';
grant execute on function app.public_listing(uuid) to souq_web;

-- 2n. API048 without location.
drop function app.my_favorites(text, uuid, integer);
create function app.my_favorites(p_after_key text, p_after_id uuid, p_limit integer)
returns table (
  listing_id uuid, saved_at timestamptz, saved_key text, available boolean, title text,
  price_minor integer, is_negotiable boolean, condition public.item_condition, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  status public.listing_status, seller_student_badge boolean, created_at timestamptz,
  primary_media_id uuid, primary_public_ready boolean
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
  select f.listing_id, f.created_at, f.created_at::text, v.ok,
         case when v.ok then l.title end,
         case when v.ok then l.price_minor end,
         case when v.ok then l.is_negotiable end,
         case when v.ok then l.condition end,
         case when v.ok then c.id end,
         case when v.ok then c.key end,
         case when v.ok then c.label_ar end,
         case when v.ok then c.label_en end,
         case when v.ok then l.status end,
         case when v.ok then false end,
         case when v.ok then l.created_at end,
         case when v.ok then pi.media_id end,
         case when v.ok then coalesce((select pg_catalog.count(*)
                     from public.media_derivative d
                    where d.media_id = pi.media_id
                      and d.visibility = 'public'
                      and d.deleted_at is null
                      and d.variant in ('w150', 'w600', 'w1200')) = 3, false) end
    from public.favorite f
    join public.listing l on l.id = f.listing_id
    join public.category c on c.id = l.category_id
    left join public.listing_image pi on pi.listing_id = l.id and pi.position = 1
    cross join lateral (select app.public_listing_visible(f.listing_id) as ok) v
   where f.user_id = v_member
     and (p_after_id is null or (f.created_at, f.listing_id) < (v_after, p_after_id))
   order by f.created_at desc, f.listing_id desc
   limit p_limit;
end;
$$;
comment on function app.my_favorites(text, uuid, integer) is
  'Task 4.5, API048, DEC96: the session member''s favorites, newest first; a hidden listing is only its id.';
grant execute on function app.my_favorites(text, uuid, integer) to souq_web;

-- 2o. API018 without location.
drop function app.profile_listings(uuid, public.listing_status, text, uuid, integer);
create function app.profile_listings(
  p_profile uuid, p_status public.listing_status, p_after_value text, p_after_id uuid,
  p_limit integer
)
returns table (
  listing_id uuid, title text, price_minor integer, is_negotiable boolean,
  condition public.item_condition, category_id uuid, category_key public.category_key,
  category_label_ar text, category_label_en text, status public.listing_status,
  seller_student_badge boolean, created_at timestamptz, sort_key text, primary_media_id uuid,
  primary_public_ready boolean
)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan'
as $$
declare
  v_after timestamptz;
begin
  if p_status is null or p_status not in ('active', 'sold') then
    perform app.raise_api_error('BAD_REQUEST', 'status', 'invalid_value');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'limit', 'out_of_range');
  end if;
  if (p_after_id is null) <> (p_after_value is null) then
    perform app.raise_api_error('INVALID_CURSOR');
  end if;
  if p_after_id is not null then
    begin
      v_after := p_after_value::timestamptz;
    exception when others then
      perform app.raise_api_error('INVALID_CURSOR');
    end;
  end if;
  if not app.public_profile_visible(p_profile) then
    return;
  end if;

  return query
  select l.id, l.title, l.price_minor, l.is_negotiable, l.condition,
         c.id, c.key, c.label_ar, c.label_en,
         l.status,
         false,
         l.created_at,
         (case when p_status = 'active' then l.created_at else l.sold_at end)::text,
         pi.media_id,
         coalesce((select pg_catalog.count(*)
                     from public.media_derivative d
                    where d.media_id = pi.media_id
                      and d.visibility = 'public'
                      and d.deleted_at is null
                      and d.variant in ('w150', 'w600', 'w1200')) = 3, false)
    from public.listing l
    join public.category c on c.id = l.category_id
    left join public.listing_image pi on pi.listing_id = l.id and pi.position = 1
   where l.seller_id = p_profile
     and l.status = p_status
     and l.moderation_hidden_at is null
     and (p_after_id is null
       or (p_status = 'active' and (l.created_at, l.id) < (v_after, p_after_id))
       or (p_status = 'sold' and (l.sold_at, l.id) < (v_after, p_after_id)))
   order by case when p_status = 'active' then l.created_at else l.sold_at end desc, l.id desc
   limit p_limit;
end;
$$;
comment on function app.profile_listings(uuid, public.listing_status, text, uuid, integer) is
  'Task 4.7, API018, DEC96: a public profile''s active or sold listing cards in keyset order.';
grant execute on function app.profile_listings(uuid, public.listing_status, text, uuid, integer)
  to souq_web;

-- 2p. DEC88: the profile's wanted tab without location.
drop function app.profile_wanted(uuid);
create function app.profile_wanted(p_profile uuid)
returns table (
  wanted_id uuid, title text, description text, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  budget_minor integer, urgent boolean, status public.wanted_status,
  requester_student_badge boolean, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
begin
  if not app.public_profile_visible(p_profile) then
    return;
  end if;

  return query
  select r.id, r.title, r.description,
         c.id, c.key, c.label_ar, c.label_en,
         r.budget_minor, r.urgent, r.status,
         false,
         r.created_at
    from public.wanted_request r
    join public.category c on c.id = r.category_id
   where r.requester_id = p_profile
     and r.status = 'active'
     and r.expires_at > v_now
     and r.moderation_hidden_at is null
   order by r.created_at desc, r.id desc
   limit 20;
end;
$$;
comment on function app.profile_wanted(uuid) is
  'Task 4.7, DEC88, DEC96: a public profile''s active wanted requests, newest first (at most 20).';
grant execute on function app.profile_wanted(uuid) to souq_web;

-- 2q. Wanted request input without location_id (internal helpers, no grant).
create or replace function app.wanted_check_structure(p_body jsonb, p_partial boolean)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_body is null or pg_catalog.jsonb_typeof(p_body) <> 'object'
    or exists (
      select 1 from pg_catalog.jsonb_object_keys(p_body) k
       where k not in ('title', 'description', 'category_id', 'budget_minor', 'urgent')
    )
    or (not p_partial and not (p_body ?& array['title', 'description', 'category_id', 'budget_minor', 'urgent']))
    or (p_body ? 'title' and pg_catalog.jsonb_typeof(p_body -> 'title') <> 'string')
    or (p_body ? 'description' and pg_catalog.jsonb_typeof(p_body -> 'description') <> 'string')
    or (p_body ? 'category_id' and pg_catalog.jsonb_typeof(p_body -> 'category_id') <> 'string')
    or (p_body ? 'budget_minor'
        and pg_catalog.jsonb_typeof(p_body -> 'budget_minor') not in ('number', 'null'))
    or (p_body ? 'urgent' and pg_catalog.jsonb_typeof(p_body -> 'urgent') <> 'boolean') then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if pg_catalog.jsonb_typeof(p_body -> 'budget_minor') = 'number'
    and (p_body ->> 'budget_minor')::numeric <> pg_catalog.trunc((p_body ->> 'budget_minor')::numeric) then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
end;
$$;

create or replace function app.wanted_check_ref(p_field text, p_value text, p_current uuid)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_value !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    perform app.raise_api_error('VALIDATION_FAILED', p_field, 'invalid_format');
  end if;
  v_id := p_value::uuid;
  if v_id is distinct from p_current
    and p_field = 'category_id'
    and not exists (select 1 from public.category c where c.id = v_id and c.is_active) then
    perform app.raise_api_error('VALIDATION_FAILED', p_field, 'unavailable');
  end if;
  return v_id;
end;
$$;

-- 2r. API045 without location_id.
create or replace function app.create_wanted(p_key uuid, p_input jsonb)
returns table (wanted_id uuid, created boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_route constant text := 'POST /api/wanted';
  v_prior jsonb;
  v_key_hash bytea;
  v_title text;
  v_description text;
  v_category uuid;
  v_budget integer;
  v_id uuid;
begin
  if p_key is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  perform app.wanted_check_structure(p_input, false);

  v_prior := app.idempotency_claim(v_route, p_key, p_input);
  if v_prior is not null then
    return query select (v_prior ->> 'wanted_id')::uuid, false;
    return;
  end if;

  v_key_hash := pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8'));
  perform app.rate_limit_take('RL05:hour', v_key_hash, 5, '1 hour');
  perform app.rate_limit_take('RL05:day', v_key_hash, 20, '1 day');

  perform 1 from public.profile p where p.id = v_member for no key update;
  if app.wanted_active_count(v_member, v_now) >= 20 then
    perform app.raise_api_error('LIMIT_REACHED');
  end if;

  v_title := app.wanted_check_title(p_input ->> 'title');
  v_category := app.wanted_check_ref('category_id', p_input ->> 'category_id', null);
  v_description := app.wanted_check_description(p_input ->> 'description');
  v_budget := app.wanted_check_budget(p_input);

  insert into public.wanted_request
    (requester_id, category_id, title, description, budget_minor, urgent,
     expires_at, created_at, updated_at)
  values
    (v_member, v_category, v_title, v_description, v_budget,
     (p_input ->> 'urgent')::boolean, v_now + interval '60 days', v_now, v_now)
  returning id into v_id;

  perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object('wanted_id', v_id));
  return query select v_id, true;
end;
$$;
comment on function app.create_wanted(uuid, jsonb) is
  'Task 4.6, API045, DEC18, RL05, DEC96: publishes one wanted request of the session member, once per key.';

-- 2s. API046 without location_id.
create or replace function app.update_wanted(p_id uuid, p_expected_version integer, p_patch jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_row record;
  v_title text;
  v_description text;
  v_category uuid;
  v_budget integer;
  v_urgent boolean;
  v_version integer;
begin
  if p_id is null or p_expected_version is null or p_expected_version < 1 then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  perform app.wanted_check_structure(p_patch, true);

  select w.requester_id, w.status, w.expires_at, w.moderation_hidden_at, w.version, w.title,
         w.description, w.category_id, w.budget_minor, w.urgent
    into v_row
    from public.wanted_request w
   where w.id = p_id
     for update;
  if not found or v_row.requester_id <> v_member then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_row.moderation_hidden_at is not null then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  if app.wanted_status_at(v_row.status, v_row.expires_at, v_now) <> 'active'
    or v_row.version <> p_expected_version then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  v_title := v_row.title;
  if p_patch ? 'title' then
    v_title := app.wanted_check_title(p_patch ->> 'title');
  end if;
  v_category := v_row.category_id;
  if p_patch ? 'category_id' then
    v_category := app.wanted_check_ref('category_id', p_patch ->> 'category_id', v_row.category_id);
  end if;
  v_description := v_row.description;
  if p_patch ? 'description' then
    v_description := app.wanted_check_description(p_patch ->> 'description');
  end if;
  v_budget := v_row.budget_minor;
  if p_patch ? 'budget_minor' then
    v_budget := app.wanted_check_budget(p_patch);
  end if;
  v_urgent := v_row.urgent;
  if p_patch ? 'urgent' then
    v_urgent := (p_patch ->> 'urgent')::boolean;
  end if;

  if v_title is not distinct from v_row.title
    and v_description is not distinct from v_row.description
    and v_category is not distinct from v_row.category_id
    and v_budget is not distinct from v_row.budget_minor
    and v_urgent is not distinct from v_row.urgent then
    return v_row.version;
  end if;

  perform app.rate_limit_take(
    'DEC87:hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')),
    30,
    '1 hour'
  );

  -- DEC46, BR41: the trigger app.wanted_offer_effects() cancels the pending offers when the
  -- budget changes.
  update public.wanted_request w
     set title = v_title,
         description = v_description,
         category_id = v_category,
         budget_minor = v_budget,
         urgent = v_urgent,
         version = w.version + 1,
         updated_at = v_now
   where w.id = p_id
  returning w.version into v_version;
  return v_version;
end;
$$;
comment on function app.update_wanted(uuid, integer, jsonb) is
  'Task 4.6, API046, DEC87, DEC96: edits an active, visible wanted request of the session member.';

-- 2t. API042 without the location filter.
drop function app.wanted_list(
  text, public.category_key, uuid, boolean, smallint, text, uuid, integer
);
create function app.wanted_list(
  p_query text, p_category public.category_key, p_urgent boolean, p_after_tier smallint,
  p_after_value text, p_after_id uuid, p_limit integer
)
returns table (
  wanted_id uuid, title text, description text, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  budget_minor integer, urgent boolean, status public.wanted_status,
  requester_student_badge boolean, created_at timestamptz, created_key text, match_tier smallint
)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan'
set pg_trgm.word_similarity_threshold = '0.5'
as $$
declare
  v_now timestamptz := app.app_now();
  v_query text := nullif(app.search_normalize(coalesce(p_query, '')), '');
  v_category uuid;
  v_patterns text[];
  v_longest text;
  v_compact text;
  v_after_created timestamptz;
begin
  if v_query is not null and pg_catalog.char_length(v_query) > 100 then
    perform app.raise_api_error('BAD_REQUEST', 'q', 'too_big');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'limit', 'out_of_range');
  end if;
  if p_category is not null then
    select c.id into v_category from public.category c where c.key = p_category;
  end if;
  if (p_after_id is null) <> (p_after_tier is null) or (p_after_id is null) <> (p_after_value is null) then
    perform app.raise_api_error('INVALID_CURSOR');
  end if;
  if p_after_id is not null then
    begin
      v_after_created := p_after_value::timestamptz;
    exception when others then
      perform app.raise_api_error('INVALID_CURSOR');
    end;
  end if;

  if v_query is not null then
    select pg_catalog.array_agg(
             '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(w.word, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%'
             order by w.ord),
           (pg_catalog.array_agg(
             '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(w.word, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%'
             order by pg_catalog.char_length(w.word) desc, w.ord))[1]
      into v_patterns, v_longest
      from pg_catalog.unnest(pg_catalog.string_to_array(v_query, ' ')) with ordinality as w(word, ord);
    v_compact := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
                   pg_catalog.replace(v_query, ' ', ''), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  end if;

  return query
  select r.id, r.title, r.description,
         c.id, c.key, c.label_ar, c.label_en,
         r.budget_minor, r.urgent, r.status,
         false,
         r.created_at, r.created_at::text,
         t.tier
    from public.wanted_request r
    join public.profile p on p.id = r.requester_id
    join public.category c on c.id = r.category_id
    cross join lateral (
      select (case
                when v_query is null then 1
                when r.search_text like all (v_patterns)
                  or pg_catalog.replace(r.search_text, ' ', '') like v_compact then 1
                else 2
              end)::smallint as tier
    ) t
   where r.status = 'active'
     and r.moderation_hidden_at is null
     and r.expires_at > v_now
     and not p.hidden_from_public
     and p.deleted_at is null
     and (v_category is null or r.category_id = v_category)
     and (p_urgent is null or r.urgent = p_urgent)
     and (v_query is null or (
           (r.search_text like v_longest
             or pg_catalog.replace(r.search_text, ' ', '') like v_compact
             or v_query operator(extensions.<%) r.search_text)
           and (r.search_text like all (v_patterns)
             or pg_catalog.replace(r.search_text, ' ', '') like v_compact
             or v_query operator(extensions.<%) r.search_text)))
     and (p_after_id is null
       or t.tier > p_after_tier
       or (t.tier = p_after_tier and (r.created_at, r.id) < (v_after_created, p_after_id)))
   order by t.tier, r.created_at desc, r.id desc
   limit p_limit;
end;
$$;
comment on function app.wanted_list(
  text, public.category_key, boolean, smallint, text, uuid, integer
) is 'Task 4.6, API042, DEC87, DEC96: public wanted cards with match tier, filters and keyset order.';
grant execute on function app.wanted_list(
  text, public.category_key, boolean, smallint, text, uuid, integer
) to souq_web;

-- 2u. API043 without location.
drop function app.public_wanted(uuid);
create function app.public_wanted(p_id uuid)
returns table (
  wanted_id uuid, title text, description text, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  budget_minor integer, urgent boolean, status public.wanted_status, created_at timestamptz,
  requester_id uuid, requester_display_name text, requester_college_id uuid,
  requester_college_key text, requester_college_label_ar text, requester_college_label_en text,
  requester_joined_at timestamptz, requester_avatar_media_id uuid,
  requester_student_badge boolean, requester_rating_count integer, can_contact boolean,
  can_offer boolean, disabled_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_viewer uuid;
  v_restricted boolean;
begin
  if not app.public_wanted_visible(p_id) then
    return;
  end if;
  select v.viewer_id, v.restricted into v_viewer, v_restricted from app.public_viewer() v;

  return query
  select r.id, r.title, r.description,
         c.id, c.key, c.label_ar, c.label_en,
         r.budget_minor, r.urgent, s.status, r.created_at,
         p.id, p.display_name,
         g.id, g.key, g.label_ar, g.label_en,
         p.joined_at, app.public_avatar(p.id), false, 0,
         a.contact,
         a.contact and coalesce(r.budget_minor, 0) > 0,
         case
           when v_viewer is null then 'sign_in_required'
           when v_viewer = r.requester_id then 'own_content'
           when v_restricted then 'account_restricted'
           when s.status <> 'active' then 'context_closed'
           when r.budget_minor is null then 'no_budget'
           when r.budget_minor = 0 then 'free_item'
         end
    from public.wanted_request r
    join public.profile p on p.id = r.requester_id
    join public.category c on c.id = r.category_id
    left join public.college g on g.id = p.college_id
    cross join lateral (select app.wanted_status_at(r.status, r.expires_at, v_now) as status) s
    cross join lateral (
      select v_viewer is not null
             and v_viewer <> r.requester_id
             and not v_restricted
             and s.status = 'active' as contact
    ) a
   where r.id = p_id;
end;
$$;
comment on function app.public_wanted(uuid) is
  'Tasks 4.6 and 4.7, API043, DEC96: a public wanted request, its requester and the reader''s capabilities, or no row.';
grant execute on function app.public_wanted(uuid) to souq_web;

-- 2v. The owner's wanted rows without location (internal), then API044 to API047's reads.
drop function app.owner_wanted(uuid);
drop function app.my_wanted(public.wanted_status, text, uuid, integer);
drop function app.owner_wanted_rows(uuid, uuid, public.wanted_status, text, uuid, integer);
create function app.owner_wanted_rows(
  p_member uuid, p_id uuid, p_status public.wanted_status, p_after_key text, p_after_id uuid,
  p_limit integer
)
returns table (
  wanted_id uuid, title text, description text, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  budget_minor integer, urgent boolean, status public.wanted_status,
  closed_reason public.wanted_closed_reason, first_closed_at timestamptz, closed_at timestamptz,
  reopen_count smallint, expires_at timestamptz, reopen_available_until timestamptz,
  moderation_hidden boolean, version integer, created_at timestamptz, updated_at timestamptz,
  sort_key text
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_after timestamptz;
begin
  if p_after_key is not null then
    begin
      v_after := p_after_key::timestamptz;
    exception when others then
      perform app.raise_api_error('INVALID_CURSOR');
    end;
  end if;
  return query
  select r.id, r.title, r.description,
         c.id, c.key, c.label_ar, c.label_en,
         r.budget_minor, r.urgent,
         e.status, e.closed_reason, e.first_closed_at, e.closed_at,
         r.reopen_count, r.expires_at,
         case
           when r.moderation_hidden_at is null and d.deadline > v_now then d.deadline
         end,
         r.moderation_hidden_at is not null,
         r.version, r.created_at, r.updated_at,
         e.sort_at::text
    from public.wanted_request r
    join public.category c on c.id = r.category_id
    cross join lateral (
      select x.expired,
             case when x.expired then 'closed'::public.wanted_status else r.status end as status,
             case when x.expired then 'expired'::public.wanted_closed_reason else r.closed_reason end as closed_reason,
             case when x.expired then coalesce(r.first_closed_at, r.expires_at) else r.first_closed_at end as first_closed_at,
             case when x.expired then r.expires_at else r.closed_at end as closed_at,
             case
               when x.expired then r.expires_at
               when r.status = 'active' then r.created_at
               else r.closed_at
             end as sort_at
        from (select r.status = 'active' and r.expires_at <= v_now as expired) x
    ) e
    cross join lateral (
      select app.wanted_reopen_deadline(e.status, r.reopen_count, e.first_closed_at, r.created_at) as deadline
    ) d
   where r.requester_id = p_member
     and (p_id is null or r.id = p_id)
     and (p_status is null or e.status = p_status)
     and (p_after_id is null or (e.sort_at, r.id) < (v_after, p_after_id))
   order by e.sort_at desc, r.id desc
   limit p_limit;
end;
$$;
comment on function app.owner_wanted_rows(uuid, uuid, public.wanted_status, text, uuid, integer) is
  'Task 4.6, DEC96: the owner rows of app.owner_wanted() and app.my_wanted(), the state now (internal).';

create function app.owner_wanted(p_id uuid)
returns table (
  wanted_id uuid, title text, description text, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  budget_minor integer, urgent boolean, status public.wanted_status,
  closed_reason public.wanted_closed_reason, first_closed_at timestamptz, closed_at timestamptz,
  reopen_count smallint, expires_at timestamptz, reopen_available_until timestamptz,
  moderation_hidden boolean, version integer, created_at timestamptz, updated_at timestamptz,
  sort_key text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  return query
  select o.wanted_id, o.title, o.description, o.category_id, o.category_key, o.category_label_ar,
         o.category_label_en, o.budget_minor, o.urgent, o.status, o.closed_reason,
         o.first_closed_at, o.closed_at, o.reopen_count, o.expires_at, o.reopen_available_until,
         o.moderation_hidden, o.version, o.created_at, o.updated_at, o.sort_key
    from app.owner_wanted_rows(v_member, p_id, null, null, null, 1) o;
end;
$$;
comment on function app.owner_wanted(uuid) is
  'Task 4.6, API045 to API047, DEC96: the session member''s own wanted request (OwnerWanted), or no row.';
grant execute on function app.owner_wanted(uuid) to souq_web;

create function app.my_wanted(
  p_status public.wanted_status, p_after_key text, p_after_id uuid, p_limit integer
)
returns table (
  wanted_id uuid, title text, description text, category_id uuid,
  category_key public.category_key, category_label_ar text, category_label_en text,
  budget_minor integer, urgent boolean, status public.wanted_status,
  closed_reason public.wanted_closed_reason, first_closed_at timestamptz, closed_at timestamptz,
  reopen_count smallint, expires_at timestamptz, reopen_available_until timestamptz,
  moderation_hidden boolean, version integer, created_at timestamptz, updated_at timestamptz,
  sort_key text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  if p_status is null then
    perform app.raise_api_error('BAD_REQUEST', 'status', 'required');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'limit', 'out_of_range');
  end if;
  if (p_after_key is null) <> (p_after_id is null) then
    perform app.raise_api_error('INVALID_CURSOR');
  end if;
  return query
  select o.wanted_id, o.title, o.description, o.category_id, o.category_key, o.category_label_ar,
         o.category_label_en, o.budget_minor, o.urgent, o.status, o.closed_reason,
         o.first_closed_at, o.closed_at, o.reopen_count, o.expires_at, o.reopen_available_until,
         o.moderation_hidden, o.version, o.created_at, o.updated_at, o.sort_key
    from app.owner_wanted_rows(v_member, null, p_status, p_after_key, p_after_id, p_limit) o;
end;
$$;
comment on function app.my_wanted(public.wanted_status, text, uuid, integer) is
  'Task 4.6, API044, DEC96: one status tab of the session member''s own wanted requests, newest first.';
grant execute on function app.my_wanted(public.wanted_status, text, uuid, integer) to souq_web;

-- 2w. SEC11, BR38: the email the worker may send, with four optional groups (DEC96).
create or replace function app.notification_email(p_notification_id uuid)
returns table (
  notification_id uuid, event_type text, email_channel text, recipient_email text,
  created_at timestamptz, deletion_deadline timestamptz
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
    end
    from public.notification n
    join app.notification_event e on e.event_type = n.event_type
    join public.profile p on p.id = n.recipient_id
    join auth.users u on u.id = p.auth_user_id
    join public.account_control c on c.user_id = p.id
    join public.notification_preference f on f.user_id = p.id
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
  'Task 3.8, SEC11, BR38, DEC96: the email the worker may send now for one notification, or no row.';

-- 2x. API029 with four groups.
drop function app.update_notification_preferences(integer, jsonb);
create function app.update_notification_preferences(p_expected_version integer, p_groups jsonb)
returns table (
  email_offers boolean, email_deals boolean, email_reports boolean, email_reviews boolean,
  preferences_version integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_key text;
  v_version integer;
  v_offers boolean;
  v_deals boolean;
  v_reports boolean;
  v_reviews boolean;
  v_new_offers boolean;
  v_new_deals boolean;
  v_new_reports boolean;
  v_new_reviews boolean;
begin
  if p_groups is null or pg_catalog.jsonb_typeof(p_groups) <> 'object' then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p_groups) as t(k) loop
    if v_key not in ('offers', 'deals', 'reports', 'reviews')
      or pg_catalog.jsonb_typeof(p_groups -> v_key) <> 'boolean' then
      perform app.raise_api_error('BAD_REQUEST');
    end if;
  end loop;

  select f.version, f.offers, f.deals, f.reports, f.reviews
    into v_version, v_offers, v_deals, v_reports, v_reviews
    from public.notification_preference f
   where f.user_id = v_id
     for update;
  if not found then
    perform app.raise_api_error('UNAUTHENTICATED');
  end if;
  if p_expected_version is null or v_version <> p_expected_version then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  v_new_offers := coalesce((p_groups ->> 'offers')::boolean, v_offers);
  v_new_deals := coalesce((p_groups ->> 'deals')::boolean, v_deals);
  v_new_reports := coalesce((p_groups ->> 'reports')::boolean, v_reports);
  v_new_reviews := coalesce((p_groups ->> 'reviews')::boolean, v_reviews);

  if (v_new_offers, v_new_deals, v_new_reports, v_new_reviews)
     is distinct from (v_offers, v_deals, v_reports, v_reviews) then
    v_version := v_version + 1;
    update public.notification_preference f
       set offers = v_new_offers,
           deals = v_new_deals,
           reports = v_new_reports,
           reviews = v_new_reviews,
           version = v_version,
           updated_at = v_now
     where f.user_id = v_id;
  end if;

  return query
  select v_new_offers, v_new_deals, v_new_reports, v_new_reviews, v_version;
end;
$$;
comment on function app.update_notification_preferences(integer, jsonb) is
  'Task 3.8, API029, FR68, BR38, DEC96: the session member''s optional email groups.';
grant execute on function app.update_notification_preferences(integer, jsonb) to souq_web;

-- 2y. API015 with four email groups.
drop function app.me();
create function app.me()
returns table (
  user_id uuid, email text, email_confirmed boolean, pending_email text, display_name text,
  college_id uuid, college_key text, college_label_ar text, college_label_en text,
  avatar_media_id uuid, avatar_pending boolean, locale public.app_locale, joined_at timestamptz,
  account_status public.account_status, suspended_until timestamptz,
  deletion_requested_at timestamptz, restricted boolean, terms_acknowledged boolean,
  roles public.app_role[], mfa_enrolled boolean, email_offers boolean, email_deals boolean,
  email_reviews boolean, email_reports boolean, preferences_version integer, version integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := app.actor_id();
  v_now timestamptz := app.app_now();
  v_limited boolean;
  v_account_status public.account_status;
  v_suspended_until timestamptz;
  v_deletion_requested_at timestamptz;
  v_restricted boolean;
  v_email_confirmed boolean;
  v_terms_acknowledged boolean;
  v_roles public.app_role[];
  v_avatar uuid;
begin
  select s.account_status, s.suspended_until, s.deletion_requested_at, s.restricted,
         s.email_confirmed, s.terms_acknowledged, s.roles
    into v_account_status, v_suspended_until, v_deletion_requested_at, v_restricted,
         v_email_confirmed, v_terms_acknowledged, v_roles
    from app.session_context() s;
  v_limited := app.limited_session();
  if v_limited then
    perform app.raise_api_error('RECOVERY_SESSION_ONLY');
  end if;
  v_avatar := app.public_avatar(v_id);

  return query
  select
    v_id,
    u.email::text,
    v_email_confirmed,
    case
      when coalesce(u.email_change, '') <> '' and u.email_change_sent_at > v_now - interval '1 hour'
      then u.email_change::text
    end,
    p.display_name,
    p.college_id,
    c.key,
    c.label_ar,
    c.label_en,
    v_avatar,
    p.avatar_id is not null and v_avatar is null,
    p.locale,
    p.joined_at,
    v_account_status,
    v_suspended_until,
    v_deletion_requested_at,
    v_restricted,
    v_terms_acknowledged,
    v_roles,
    exists (
      select 1 from auth.mfa_factors f where f.user_id = v_id and f.status = 'verified'
    ),
    n.offers,
    n.deals,
    n.reviews,
    n.reports,
    n.version,
    p.version
    from public.profile p
    join auth.users u on u.id = p.auth_user_id
    join public.notification_preference n on n.user_id = p.id
    left join public.college c on c.id = p.college_id
   where p.id = v_id;
  if not found then
    perform app.raise_api_error('UNAUTHENTICATED');
  end if;
end;
$$;
comment on function app.me() is
  'Tasks 3.5, 3.6 and 4.7, API015, DEC58, DEC77, DEC96: the private account fields of this session''s member.';
grant execute on function app.me() to souq_web;

-- 3. The meetup objects, the location columns and the meeting points.
drop trigger meetup_refuse_blocked on public.meetup;
drop trigger meetup_realtime on public.meetup;
drop trigger meetup_transition_guard on public.meetup;
drop trigger meetup_binding on public.meetup;
drop function app.propose_meetup(uuid, uuid, jsonb);
drop function app.decide_meetup(uuid, text, integer, uuid);
drop function app.conversation_meetups(uuid, uuid[]);
drop function app.meetup_detail(uuid);
drop function app.meetup_reminders(integer);
drop function app.expire_meetups(integer);
drop function app.cancel_meetup_rows(uuid[], public.meetup_cancel_reason, uuid);
drop function app.meetup_cancellable(public.meetup_status, timestamptz, timestamptz);
drop function app.meetup_status_at(public.meetup_status, timestamptz, timestamptz);
drop function app.meetup_binding();
drop function app.meetup_transition_guard();
drop function app.meetup_realtime();
drop table public.meetup;

alter table public.listing drop column location_id;
alter table public.wanted_request drop column location_id;
alter table public.notification_preference drop column meetups;

delete from app.notification_event e where e.event_type like 'meetup.%';
alter table app.notification_event drop constraint notification_event_email;
alter table app.notification_event add constraint notification_event_email
  check (email in ('required', 'offers', 'deals', 'reports', 'reviews', 'none'));

drop function app.active_meeting_points();
drop table public.meeting_point;

-- 4. The enum types without 'meetup'.
-- 4a. public.message_type: two CHECKs name it; they are dropped and added again unchanged.
alter table public.message drop constraint message_system_sender;
alter table public.message drop constraint message_text_body;
alter type public.message_type rename to message_type_dec96;
create type public.message_type as enum ('text', 'image', 'offer', 'system');
alter table public.message
  alter column type type public.message_type using type::text::public.message_type;
alter table public.message
  add constraint message_system_sender check ((type = 'system') = (sender_id is null)),
  add constraint message_text_body check (type <> 'text' or body is not null);
drop type public.message_type_dec96;

-- 4b. public.notification_context_type: app.notify() and app.my_notifications() name it in their
-- signatures, so they are dropped and created again unchanged, with the same grants.
drop function app.notify(uuid, text, public.notification_context_type, uuid, text);
drop function app.my_notifications(timestamptz, uuid, integer);
alter type public.notification_context_type rename to notification_context_type_dec96;
create type public.notification_context_type as enum (
  'conversation', 'offer', 'deal', 'review', 'report', 'listing', 'wanted', 'account',
  'student_verification'
);
alter table public.notification
  alter column context_type type public.notification_context_type
  using context_type::text::public.notification_context_type;
drop type public.notification_context_type_dec96;

create function app.notify(
  p_recipient uuid, p_event_type text, p_context_type public.notification_context_type,
  p_context_id uuid, p_dedupe_key text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_email text;
begin
  insert into public.notification (recipient_id, event_type, context_type, context_id, dedupe_key)
  values (p_recipient, p_event_type, p_context_type, p_context_id, p_dedupe_key)
  on conflict (recipient_id, dedupe_key) do nothing
  returning id into v_id;
  if v_id is null then
    select n.id into v_id from public.notification n
     where n.recipient_id = p_recipient and n.dedupe_key = p_dedupe_key;
    return v_id;
  end if;

  select e.email into v_email from app.notification_event e where e.event_type = p_event_type;
  if v_email is distinct from 'none' then
    perform app.enqueue_job(
      'email.send',
      pg_catalog.jsonb_build_object('notification_id', v_id),
      'email.send:' || v_id::text
    );
  end if;
  return v_id;
end;
$$;

create function app.my_notifications(p_before_created timestamptz, p_before_id uuid, p_limit integer)
returns table (
  id uuid, event_type text, context_type public.notification_context_type, context_id uuid,
  read_at timestamptz, created_at timestamptz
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
  select n.id, n.event_type, n.context_type, n.context_id, n.read_at, n.created_at
    from public.notification n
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
  'Task 3.8, API078, FR48, RET07: the session member''s notifications of the last 90 days.';
grant execute on function app.my_notifications(timestamptz, uuid, integer) to souq_web;

-- 4c. The meetup and meeting-point types.
drop type public.meetup_status;
drop type public.meetup_cancel_reason;
drop type public.meeting_point_kind;
