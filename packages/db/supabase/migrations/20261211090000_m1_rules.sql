-- Task m1 (plan/task-m1.md, items ب, ج, ز and ك): the owner's decisions DEC97, DEC98, DEC101 and
-- DEC102 of 10 December 2026 (docs/addendum-v3.1.md). Forward only; the data changes touch the
-- local database only (no hosted database exists before cost stage 1, DEC62).
--  1. DEC98 (ج1, ج2): every amount is whole riyals, still stored in halalas. Fractional amounts
--     already stored are rounded explicitly to the nearest riyal (half away from zero) within
--     their bounds, then CHECKs keep listing.price_minor, wanted_request.budget_minor and
--     offer.amount_minor multiples of 100. A positive amount below half a riyal becomes 1 riyal,
--     not 0, so a priced listing or a budget never turns into a free item. The counts are printed.
--  2. DEC97: a listing has 0 to 10 images (app.publish_listing, app.update_listing, and the
--     deferred trigger listing_images_required is dropped at the end, 2c); a listing
--     published without images queues no media.publish. DEC98 there: too_many_decimals.
--  3. DEC98: the wanted budget (app.wanted_check_budget) and the offer amount (app.send_offer).
--  4. DEC101: a wanted request ends 30 days after creation and is never active after day 60
--     (CHECK wanted_lifetime); one reopening within 30 days of the first closure, before day 60,
--     ending at the earlier of reopening + 30 days and creation + 60 days. Rows beyond day 60 are
--     shortened to it first.
--  5. DEC102: no favorite on one's own listing (app.save_favorite: SELF_ACTION); the existing ones
--     are deleted.

-- 1. DEC98.
do $$
declare
  v_listings integer;
  v_wanted integer;
  v_offers integer;
begin
  update public.listing l
     set price_minor = case
                         when l.price_minor > 0
                           then greatest(100, (pg_catalog.round(l.price_minor / 100.0) * 100)::integer)
                         else 0
                       end,
         version = l.version + 1,
         updated_at = app.app_now()
   where l.price_minor % 100 <> 0;
  get diagnostics v_listings = row_count;

  update public.wanted_request w
     set budget_minor = greatest(100, (pg_catalog.round(w.budget_minor / 100.0) * 100)::integer),
         version = w.version + 1,
         updated_at = app.app_now()
   where w.budget_minor is not null and w.budget_minor % 100 <> 0;
  get diagnostics v_wanted = row_count;

  -- FR65's guard forbids any change of an offer's amount; this one correction runs without it.
  alter table public.offer disable trigger offer_transition_guard;
  update public.offer o
     set amount_minor = greatest(100, (pg_catalog.round(o.amount_minor / 100.0) * 100)::integer)
   where o.amount_minor % 100 <> 0;
  get diagnostics v_offers = row_count;
  alter table public.offer enable trigger offer_transition_guard;

  raise notice 'DEC98: % listing prices, % wanted budgets and % offer amounts rounded to the nearest riyal',
    v_listings, v_wanted, v_offers;
end;
$$;

alter table public.listing
  add constraint listing_price_whole_riyals check (price_minor % 100 = 0);
alter table public.wanted_request
  add constraint wanted_budget_whole_riyals check (budget_minor is null or budget_minor % 100 = 0);
alter table public.offer
  add constraint offer_amount_whole_riyals check (amount_minor % 100 = 0);

-- 2a. API034 (DEC97, DEC98).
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
  elsif (p_input ->> 'price_minor')::numeric % 100 <> 0 then
    -- DEC98: whole riyals.
    perform app.raise_api_error('VALIDATION_FAILED', 'price_minor', 'too_many_decimals');
  end if;
  v_price := (p_input ->> 'price_minor')::integer;
  v_negotiable := (p_input ->> 'is_negotiable')::boolean;
  if v_price = 0 and v_negotiable then
    perform app.raise_api_error('VALIDATION_FAILED', 'is_negotiable', 'not_allowed');
  end if;

  -- 7. The images (BR06, DEC08, DEC97, TC07): 0 to 10.
  v_count := pg_catalog.jsonb_array_length(p_input -> 'media_ids');
  if v_count > 10 then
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
  v_media := coalesce(v_media, '{}'::uuid[]);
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

  -- DEC97: a listing without images has nothing to copy.
  if v_count > 0 then
    perform app.enqueue_job(
      'media.publish',
      pg_catalog.jsonb_build_object('listing_id', v_id),
      'media.publish:' || v_id::text
    );
  end if;

  perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object('listing_id', v_id));
  return query select v_id, true;
end;
$$;
comment on function app.publish_listing(uuid, jsonb) is
  'Task 4.2, API034, FR22, RL05, DEC96, DEC97, DEC98: publishes one listing with its ready images, once per key.';

-- 2b. API035 (DEC97, DEC98). An empty media_ids detaches every image; media.publish then removes
-- the public copies.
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
    elsif (p_patch ->> 'price_minor')::numeric % 100 <> 0 then
      -- DEC98: whole riyals.
      perform app.raise_api_error('VALIDATION_FAILED', 'price_minor', 'too_many_decimals');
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

  -- 5. The images (BR06, DEC08, DEC97, TC07): 0 to 10.
  select coalesce(pg_catalog.array_agg(i.media_id order by i.position), '{}'::uuid[])
    into v_old_media
    from public.listing_image i
   where i.listing_id = p_id;
  v_media := v_old_media;
  if p_patch ? 'media_ids' then
    v_count := pg_catalog.jsonb_array_length(p_patch -> 'media_ids');
    if v_count > 10 then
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
    v_media := coalesce(v_media, '{}'::uuid[]);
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
  'Task 4.4, API035, DEC85, DEC96, DEC97, DEC98: edits an active, visible listing of the session member, with expected_version.';

-- 3a. API045 and API046 (DEC98): the budget is null or whole riyals, 0 to 50,000. Internal, no
-- grant.
create or replace function app.wanted_check_budget(p_body jsonb)
returns integer
language plpgsql
stable
set search_path = ''
as $$
begin
  if pg_catalog.jsonb_typeof(p_body -> 'budget_minor') = 'null' then
    return null;
  end if;
  if (p_body ->> 'budget_minor')::numeric < 0 then
    perform app.raise_api_error('VALIDATION_FAILED', 'budget_minor', 'too_small');
  elsif (p_body ->> 'budget_minor')::numeric > 5000000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'budget_minor', 'too_big');
  elsif (p_body ->> 'budget_minor')::numeric % 100 <> 0 then
    -- DEC98: whole riyals.
    perform app.raise_api_error('VALIDATION_FAILED', 'budget_minor', 'too_many_decimals');
  end if;
  return (p_body ->> 'budget_minor')::integer;
end;
$$;

-- 3b. API057 (DEC98): whole riyals, 1 to 50,000.
create or replace function app.send_offer(p_conversation uuid, p_client_message_id uuid, p_amount integer)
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
  -- DEC98: whole riyals.
  if p_amount % 100 <> 0 then
    perform app.raise_api_error('VALIDATION_FAILED', 'amount_minor', 'too_many_decimals');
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
  'Task 5.5, API057, FR33, FR34, BR09, BR33, RL08, DEC93, DEC98: the buyer''s price offer card, or the saved one.';

-- 4. DEC101.
do $$
declare
  v_shortened integer;
begin
  update public.wanted_request w
     set expires_at = w.created_at + interval '60 days',
         version = w.version + 1,
         updated_at = app.app_now()
   where w.expires_at > w.created_at + interval '60 days';
  get diagnostics v_shortened = row_count;
  raise notice 'DEC101: % wanted requests shortened to day 60', v_shortened;
end;
$$;

alter table public.wanted_request drop constraint wanted_lifetime;
-- BR37, DEC101: never active beyond day 60 from creation.
alter table public.wanted_request
  add constraint wanted_lifetime check (
    expires_at > created_at and expires_at <= created_at + interval '60 days'
  );

-- 4a. DEC19, DEC101: 30 days after the first closure, and never after day 60 from creation.
-- Internal, no grant.
create or replace function app.wanted_reopen_deadline(
  p_status public.wanted_status,
  p_reopen_count smallint,
  p_first_closed_at timestamptz,
  p_created_at timestamptz
)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select case
           when p_status in ('found', 'closed') and p_reopen_count = 0 and p_first_closed_at is not null
             then least(p_first_closed_at + interval '30 days', p_created_at + interval '60 days')
         end
$$;
comment on function app.wanted_reopen_deadline(public.wanted_status, smallint, timestamptz, timestamptz) is
  'Task 4.6, DEC19, DEC101: the end of the single reopening window, or null.';

-- 4b. API045 (DEC101): active for 30 days.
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
     (p_input ->> 'urgent')::boolean, v_now + interval '30 days', v_now, v_now)
  returning id into v_id;

  perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object('wanted_id', v_id));
  return query select v_id, true;
end;
$$;
comment on function app.create_wanted(uuid, jsonb) is
  'Task 4.6, API045, DEC18, RL05, DEC96, DEC101: publishes one wanted request of the session member, once per key.';

-- 4c. API047 (DEC19, DEC101): a reopened request ends at the earlier of now + 30 days and
-- creation + 60 days.
create or replace function app.transition_wanted(p_id uuid, p_action text, p_expected_version integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_row record;
  v_status public.wanted_status;
  v_first_closed timestamptz;
  v_deadline timestamptz;
  v_version integer;
begin
  if p_id is null or p_expected_version is null or p_expected_version < 1
    or p_action is null or p_action not in ('found', 'close', 'reopen') then
    perform app.raise_api_error('BAD_REQUEST');
  end if;

  if p_action = 'reopen' then
    perform 1 from public.profile p where p.id = v_member for no key update;
  end if;

  select w.requester_id, w.status, w.expires_at, w.first_closed_at, w.reopen_count,
         w.moderation_hidden_at, w.version, w.created_at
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
  if v_row.version <> p_expected_version then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  v_status := app.wanted_status_at(v_row.status, v_row.expires_at, v_now);
  v_first_closed := case
                      when v_row.status = 'active' and v_status = 'closed'
                        then coalesce(v_row.first_closed_at, v_row.expires_at)
                      else v_row.first_closed_at
                    end;

  if p_action in ('found', 'close') then
    if v_status <> 'active' then
      perform app.raise_api_error('STATE_CONFLICT');
    end if;
    -- DEC46, BR41: task 5.5 cancels the pending offers here (context_closed).
    update public.wanted_request w
       set status = case when p_action = 'found' then 'found' else 'closed' end::public.wanted_status,
           closed_reason = case when p_action = 'close' then 'owner'::public.wanted_closed_reason end,
           closed_at = v_now,
           first_closed_at = coalesce(w.first_closed_at, v_now),
           version = w.version + 1,
           updated_at = v_now
     where w.id = p_id
    returning w.version into v_version;
    return v_version;
  end if;

  if v_status not in ('found', 'closed') or v_row.reopen_count <> 0 then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  v_deadline := app.wanted_reopen_deadline(v_status, v_row.reopen_count, v_first_closed, v_row.created_at);
  if v_deadline is null or v_now >= v_deadline then
    perform app.raise_api_error('DEADLINE_PASSED');
  end if;
  if app.wanted_active_count(v_member, v_now) >= 20 then
    perform app.raise_api_error('LIMIT_REACHED');
  end if;
  update public.wanted_request w
     set status = 'active',
         closed_reason = null,
         closed_at = null,
         first_closed_at = v_first_closed,
         reopen_count = 1,
         expires_at = least(v_now + interval '30 days', w.created_at + interval '60 days'),
         version = w.version + 1,
         updated_at = v_now
   where w.id = p_id
  returning w.version into v_version;
  return v_version;
end;
$$;
comment on function app.transition_wanted(uuid, text, integer) is
  'Task 4.6, API047, DEC19, DEC87, DEC101: found, close or reopen one wanted request of the session member.';

-- 5. DEC102.
do $$
declare
  v_deleted integer;
begin
  delete from public.favorite f
   using public.listing l
   where l.id = f.listing_id and l.seller_id = f.user_id;
  get diagnostics v_deleted = row_count;
  raise notice 'DEC102: % favorites of their owners'' own listings deleted', v_deleted;
end;
$$;

-- 5a. API049 (DEC86, DEC102): as in task 4.5, with the member's own listing refused
-- (SELF_ACTION) after the visibility check, so a hidden one stays NOT_FOUND.
create or replace function app.save_favorite(p_listing uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_count integer;
begin
  if p_listing is null or not app.public_listing_visible(p_listing) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  -- DEC102: never the member's own listing.
  if exists (select 1 from public.listing l where l.id = p_listing and l.seller_id = v_member) then
    perform app.raise_api_error('SELF_ACTION');
  end if;

  perform 1 from public.profile p where p.id = v_member for no key update;
  if exists (
    select 1 from public.favorite f where f.user_id = v_member and f.listing_id = p_listing
  ) then
    return;
  end if;

  select pg_catalog.count(*) into v_count from public.favorite f where f.user_id = v_member;
  if v_count >= 500 then
    perform app.raise_api_error('LIMIT_REACHED');
  end if;

  insert into public.favorite (user_id, listing_id, created_at)
  values (v_member, p_listing, app.app_now())
  on conflict (user_id, listing_id) do nothing;

  perform app.rate_limit_take(
    'DEC86:hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')),
    120,
    '1 hour'
  );
end;
$$;
comment on function app.save_favorite(uuid) is
  'Task 4.5, API049, DEC86, DEC102: saves another member''s visible listing in the session member''s favorites, idempotent.';

-- 5b. is_favorite (task 4.5, item 4; DEC102): which of the given listings the reader saved, and
-- which are the reader's own (own true), so the cards and the listing page leave the favorite
-- control out on them. Part of a public read: a guest, a limited session (DEC73) or a session
-- that is no longer live reads no row (app.public_viewer). At most 51 ids, a market page. The
-- two sets never meet (DEC102: no favorite on one's own listing).
drop function app.favorite_flags(uuid[]);
create function app.favorite_flags(p_listings uuid[])
returns table (listing_id uuid, own boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_viewer uuid;
begin
  if p_listings is null or pg_catalog.cardinality(p_listings) > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'listing_ids', 'out_of_range');
  end if;
  select v.viewer_id into v_viewer from app.public_viewer() v;
  if v_viewer is null then
    return;
  end if;
  return query
  select f.listing_id, false
    from public.favorite f
   where f.user_id = v_viewer
     and f.listing_id = any (p_listings)
  union all
  select l.id, true
    from public.listing l
   where l.seller_id = v_viewer
     and l.id = any (p_listings);
end;
$$;
comment on function app.favorite_flags(uuid[]) is
  'Task 4.5, DEC102: which of the given listings the reader saved (own false) or owns (own true); no row for a guest.';
grant execute on function app.favorite_flags(uuid[]) to souq_web;

-- 2c. DEC97: BR06's deferred "at least one image" check of task 4.2 goes; a listing may have none.
drop trigger listing_images_required_on_listing on public.listing;
drop trigger listing_images_required_on_image on public.listing_image;
drop function app.listing_images_required();
