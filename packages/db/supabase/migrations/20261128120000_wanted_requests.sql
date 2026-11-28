-- Task 4.6 (plan/task-4.6.md): wanted requests. FR25, FR26, FR27, UC08, UC09, BR37, DEC18, DEC19,
-- DEC67, DEC84, DEC87, RL04, RL05, API042 to API047, TC10, TC11, TC37, TC38.
--  1. public.wanted_request: RLS on, no grant and no policy (DEC77). The lifecycle columns agree
--     with the status (CHECK), and no request is active after day 90 (CHECK, BR37).
--  2. The event wanted.expired, in-app only (DEC87).
--  3. Internal helpers: the state at a time (an active request past expires_at is closed, expired),
--     the reopen deadline (DEC19) and what the public may see (owner item 1).
--  4. API045: app.create_wanted(). API046: app.update_wanted(). API047: app.transition_wanted().
--  5. Reads for souq_web: app.wanted_list() (API042), app.public_wanted() (API043),
--     app.my_wanted() (API044) and app.owner_wanted() (the answer of API045 to API047).
--  6. The expiry for souq_worker: app.expire_wanted_requests() (wanted.expire, DEC71).
-- The limits are the same as packages/domain/src/wanted.ts (tests/integration/wanted.test.ts
-- compares them): title 5 to 100 and description 10 to 1000 code points after NFC and trim, budget
-- null or 0 to 5,000,000 halalas (DEC18), 60 days, one reopening within 30 days of the first
-- closure and never after day 90 (DEC19), 20 active requests and RL05's 5 an hour and 20 a day
-- with the listings, 30 edits an hour (DEC87).
-- The time of a state is the database's: an active request is closed, expired, from expires_at
-- on, in every read and every write, whether or not the worker has run yet (DEC87: the first
-- closure is expires_at itself). The worker only makes it lasting.
-- DEC46 and BR41 (pending offers on a budget change or a closure): task 5.5 adds the
-- cancellations to app.update_wanted() and app.transition_wanted(). DEC61 (account_deletion):
-- task 8.1. API116 (moderation_hidden_at): task 7.5. No audit (not an administrative action).

-- 1. One wanted request (chapter 08 WantedRequest, DEC18). Null budget is "no stated budget",
-- zero a free-item request. The location is an optional suggested meeting point.
create table public.wanted_request (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profile (id),
  category_id uuid not null references public.category (id),
  location_id uuid references public.meeting_point (id),
  title text not null,
  description text not null,
  budget_minor integer,
  urgent boolean not null default false,
  status public.wanted_status not null default 'active',
  closed_reason public.wanted_closed_reason,
  first_closed_at timestamptz,
  closed_at timestamptz,
  reopen_count smallint not null default 0,
  expires_at timestamptz not null,
  moderation_hidden_at timestamptz,
  search_text text generated always as (app.search_normalize(title || ' ' || description)) stored,
  version integer not null default 1,
  created_at timestamptz not null default app.app_now(),
  updated_at timestamptz not null default app.app_now(),
  constraint wanted_title_rules check (
    title = app.normalize_text(title)
    and pg_catalog.char_length(title) between 5 and 100
    and title !~ U&'[!0001-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!'
  ),
  constraint wanted_description_rules check (
    description = app.normalize_text(description)
    and pg_catalog.char_length(description) between 10 and 1000
    and description !~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!'
  ),
  constraint wanted_budget_range check (budget_minor is null or budget_minor between 0 and 5000000),
  constraint wanted_reopen_once check (reopen_count in (0, 1)),
  -- BR37: never active beyond day 90 from creation.
  constraint wanted_lifetime check (
    expires_at > created_at and expires_at <= created_at + interval '90 days'
  ),
  -- DEC87: a status has exactly its columns. A reopened request remembers its first closure.
  constraint wanted_lifecycle_columns check (
    (case status
       when 'active' then closed_at is null and closed_reason is null
       when 'found' then closed_at is not null and first_closed_at is not null and closed_reason is null
       when 'closed' then closed_at is not null and first_closed_at is not null and closed_reason is not null
     end)
    and (reopen_count = 0 or first_closed_at is not null)
  ),
  constraint wanted_version_positive check (version >= 1)
);
alter table public.wanted_request enable row level security;
comment on table public.wanted_request is
  'Task 4.6, FR26, DEC18: one wanted request and its lifecycle (RLS on, no grant, DEC77).';

-- API042: active and not hidden, newest first (the trigram indexes serve a query, DEC84).
create index wanted_public_newest on public.wanted_request (created_at desc, id desc)
  where status = 'active' and moderation_hidden_at is null;
create index wanted_search_trgm on public.wanted_request
  using gin (search_text extensions.gin_trgm_ops)
  where status = 'active' and moderation_hidden_at is null;
create index wanted_search_compact_trgm on public.wanted_request
  using gin ((pg_catalog.replace(search_text, ' ', '')) extensions.gin_trgm_ops)
  where status = 'active' and moderation_hidden_at is null;
-- RL05's 20 active requests and API044 (on requester_id alone, as listing_seller in task 4.4).
create index wanted_requester on public.wanted_request (requester_id);
-- wanted.expire: the active requests by their end.
create index wanted_active_expiry on public.wanted_request (expires_at) where status = 'active';

-- 2. DEC87: the end of a request, in-app only (no email).
insert into app.notification_event (event_type, email) values ('wanted.expired', 'none');

-- 3a. The state of a request at a time: an active one past expires_at is closed (DEC87).
-- Internal, no grant.
create function app.wanted_status_at(
  p_status public.wanted_status,
  p_expires_at timestamptz,
  p_now timestamptz
)
returns public.wanted_status
language sql
immutable
set search_path = ''
as $$
  select case
           when p_status = 'active' and p_expires_at <= p_now then 'closed'::public.wanted_status
           else p_status
         end
$$;
comment on function app.wanted_status_at(public.wanted_status, timestamptz, timestamptz) is
  'Task 4.6, DEC87: the status of a wanted request at a time (active past expires_at is closed).';

-- 3b. DEC19: the end of the reopening window of a closed or found request that was never
-- reopened, or null: 30 days after the first closure, and never after day 90 from creation.
-- Internal, no grant.
create function app.wanted_reopen_deadline(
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
             then least(p_first_closed_at + interval '30 days', p_created_at + interval '90 days')
         end
$$;
comment on function app.wanted_reopen_deadline(public.wanted_status, smallint, timestamptz, timestamptz) is
  'Task 4.6, DEC19: the end of the single reopening window, or null.';

-- 3c. Owner item 1: what the public may see of a request. Any status (a found or closed request
-- keeps its page, with its state), not hidden by moderation, of a requester who is neither hidden
-- (suspended, banned, awaiting deletion: profile.hidden_from_public) nor deleted. Tasks 5.1 and
-- 7.2 use it too. Internal, no grant.
create function app.public_wanted_visible(p_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.wanted_request w
      join public.profile p on p.id = w.requester_id
     where w.id = p_id
       and w.moderation_hidden_at is null
       and not p.hidden_from_public
       and p.deleted_at is null
  )
$$;
comment on function app.public_wanted_visible(uuid) is
  'Task 4.6: whether the public may read a wanted request (not hidden, visible requester).';

-- 3d. The fields of WantedInput and WantedPatch, with the rules of @souq/domain (wanted.ts): the
-- first problem as VALIDATION_FAILED with its field code. Internal, no grant.
create function app.wanted_check_title(p_title text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_title text := app.normalize_text(p_title);
begin
  if v_title = '' then
    perform app.raise_api_error('VALIDATION_FAILED', 'title', 'required');
  elsif v_title ~ U&'[!0001-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
    perform app.raise_api_error('VALIDATION_FAILED', 'title', 'invalid_format');
  elsif pg_catalog.char_length(v_title) < 5 then
    perform app.raise_api_error('VALIDATION_FAILED', 'title', 'too_small');
  elsif pg_catalog.char_length(v_title) > 100 then
    perform app.raise_api_error('VALIDATION_FAILED', 'title', 'too_big');
  end if;
  return v_title;
end;
$$;

create function app.wanted_check_description(p_description text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_description text := app.normalize_text(
    pg_catalog.replace(pg_catalog.replace(p_description, E'\r\n', E'\n'), E'\r', E'\n')
  );
begin
  if v_description = '' then
    perform app.raise_api_error('VALIDATION_FAILED', 'description', 'required');
  elsif v_description ~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
    perform app.raise_api_error('VALIDATION_FAILED', 'description', 'invalid_format');
  elsif pg_catalog.char_length(v_description) < 10 then
    perform app.raise_api_error('VALIDATION_FAILED', 'description', 'too_small');
  elsif pg_catalog.char_length(v_description) > 1000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'description', 'too_big');
  end if;
  return v_description;
end;
$$;

-- The budget of a body whose budget_minor key is present: null, or an integer 0 to 5,000,000.
create function app.wanted_check_budget(p_body jsonb)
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
  end if;
  return (p_body ->> 'budget_minor')::integer;
end;
$$;

-- The structure of WantedInput (p_partial false) or WantedPatch without expected_version
-- (p_partial true): its keys and their JSON types, else BAD_REQUEST.
create function app.wanted_check_structure(p_body jsonb, p_partial boolean)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_body is null or pg_catalog.jsonb_typeof(p_body) <> 'object'
    or exists (
      select 1 from pg_catalog.jsonb_object_keys(p_body) k
       where k not in ('title', 'description', 'category_id', 'location_id', 'budget_minor', 'urgent')
    )
    or (not p_partial and not (p_body ?& array['title', 'description', 'category_id', 'budget_minor', 'urgent']))
    or (p_body ? 'title' and pg_catalog.jsonb_typeof(p_body -> 'title') <> 'string')
    or (p_body ? 'description' and pg_catalog.jsonb_typeof(p_body -> 'description') <> 'string')
    or (p_body ? 'category_id' and pg_catalog.jsonb_typeof(p_body -> 'category_id') <> 'string')
    or (p_body ? 'location_id'
        and pg_catalog.jsonb_typeof(p_body -> 'location_id') not in ('string', 'null'))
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

-- A category or meeting point id of a body: invalid_format, or unavailable when it is not active
-- (a stored one that is not changed stays, as in task 4.4).
create function app.wanted_check_ref(p_field text, p_value text, p_current uuid)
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
  if v_id is distinct from p_current and (
       (p_field = 'category_id'
        and not exists (select 1 from public.category c where c.id = v_id and c.is_active))
    or (p_field = 'location_id'
        and not exists (select 1 from public.meeting_point m where m.id = v_id and m.is_active))) then
    perform app.raise_api_error('VALIDATION_FAILED', p_field, 'unavailable');
  end if;
  return v_id;
end;
$$;

-- The member's active requests now, under the profile lock their caller holds (RL05: 20).
create function app.wanted_active_count(p_member uuid, p_now timestamptz)
returns bigint
language sql
stable
set search_path = ''
as $$
  select pg_catalog.count(*)
    from public.wanted_request w
   where w.requester_id = p_member and w.status = 'active' and w.expires_at > p_now
$$;

-- 4a. API045 (FR26, UC08, BR37, DEC18, RL05, TC11, TC37). The server has already checked the body
-- with the rules of @souq/domain (all field errors at once); this checks everything again and
-- raises the first problem. Order, as app.publish_listing (task 4.2):
--  1. app.assert_active_member(): session, deletion, restriction, email, current terms.
--  2. The structure: the contract's WantedInput, else BAD_REQUEST.
--  3. app.idempotency_claim(): the same key and payload returns the same request (200); another
--     payload is IDEMPOTENCY_CONFLICT (UC08: no duplicate logical publication).
--  4. RL05: 5 an hour and 20 a day, the same counters as the listings (scope and key).
--  5. The member's profile row is locked, then the active requests counted: 20 is LIMIT_REACHED.
--     A request hidden by moderation is still active.
--  6. The fields, in the form's order; an inactive category or meeting point is unavailable.
--  7. The request, active for 60 days (DEC18). No audit and no notification.
create function app.create_wanted(p_key uuid, p_input jsonb)
returns table (wanted_id uuid, created boolean)
language plpgsql
volatile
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
  v_location uuid;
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
  if pg_catalog.jsonb_typeof(p_input -> 'location_id') = 'string' then
    v_location := app.wanted_check_ref('location_id', p_input ->> 'location_id', null);
  end if;
  v_budget := app.wanted_check_budget(p_input);

  insert into public.wanted_request
    (requester_id, category_id, location_id, title, description, budget_minor, urgent,
     expires_at, created_at, updated_at)
  values
    (v_member, v_category, v_location, v_title, v_description, v_budget,
     (p_input ->> 'urgent')::boolean, v_now + interval '60 days', v_now, v_now)
  returning id into v_id;

  perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object('wanted_id', v_id));
  return query select v_id, true;
end;
$$;
comment on function app.create_wanted(uuid, jsonb) is
  'Task 4.6, API045, DEC18, RL05: publishes one wanted request of the session member, once per key.';
grant execute on function app.create_wanted(uuid, jsonb) to souq_web;

-- 4b. API046 (FR27, UC09, DEC87, TC10). Order:
--  1. app.assert_active_member(), then the structure (WantedPatch), else BAD_REQUEST.
--  2. The request, locked: another member's or unknown is NOT_FOUND (TC10, no hint that it
--     exists); hidden by moderation is FORBIDDEN (owner rule of task 4.4); not active now (an
--     active one past expires_at is closed) or another version is STATE_CONFLICT.
--  3. The fields that were sent, merged; a stored category or meeting point that was deactivated
--     stays while it is not changed. created_at never changes (UC09).
--  4. Nothing changed: the current version, nothing counted.
--  5. DEC87: one of 30 successful edits per member per hour, in this transaction (DEC70).
-- DEC46, BR41: task 5.5 cancels the pending offers here when the budget changes.
create function app.update_wanted(p_id uuid, p_expected_version integer, p_patch jsonb)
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
  v_title text;
  v_description text;
  v_category uuid;
  v_location uuid;
  v_budget integer;
  v_urgent boolean;
  v_version integer;
begin
  if p_id is null or p_expected_version is null or p_expected_version < 1 then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  perform app.wanted_check_structure(p_patch, true);

  select w.requester_id, w.status, w.expires_at, w.moderation_hidden_at, w.version, w.title,
         w.description, w.category_id, w.location_id, w.budget_minor, w.urgent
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
  v_location := v_row.location_id;
  if p_patch ? 'location_id' then
    if pg_catalog.jsonb_typeof(p_patch -> 'location_id') = 'null' then
      v_location := null;
    else
      v_location := app.wanted_check_ref('location_id', p_patch ->> 'location_id', v_row.location_id);
    end if;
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
    and v_location is not distinct from v_row.location_id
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

  -- DEC46, BR41: task 5.5 cancels the pending offers here when the budget changes.
  update public.wanted_request w
     set title = v_title,
         description = v_description,
         category_id = v_category,
         location_id = v_location,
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
  'Task 4.6, API046, DEC87: edits an active, visible wanted request of the session member.';
grant execute on function app.update_wanted(uuid, integer, jsonb) to souq_web;

-- 4c. API047 (FR27, UC09, BR37, DEC19, DEC87, TC38). Order:
--  1. app.assert_active_member(), then the structure (the three actions), else BAD_REQUEST.
--  2. reopen only: the member's profile row is locked before the request, as publication does,
--     so two reopenings at once cannot pass 20 active requests (LIMIT_REACHED).
--  3. The request, locked: NOT_FOUND, FORBIDDEN when hidden, STATE_CONFLICT for another version.
--  4. The state now (an active request past expires_at is closed, expired, its first closure
--     being expires_at, DEC87), then the table of DEC87:
--     - found, close: from active only; the first closure is written once.
--     - reopen: from found or closed, never twice (STATE_CONFLICT); before the deadline of
--       app.wanted_reopen_deadline() (DEADLINE_PASSED after); the new end is the earlier of now +
--       30 days and creation + 90 days (DEC19).
--     Anything else is STATE_CONFLICT.
-- Not counted in RL05 nor in DEC87's edits. No audit, no notification.
-- DEC46, BR41: task 5.5 cancels the pending offers with context_closed on found and close.
create function app.transition_wanted(p_id uuid, p_action text, p_expected_version integer)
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
         expires_at = least(v_now + interval '30 days', w.created_at + interval '90 days'),
         version = w.version + 1,
         updated_at = v_now
   where w.id = p_id
  returning w.version into v_version;
  return v_version;
end;
$$;
comment on function app.transition_wanted(uuid, text, integer) is
  'Task 4.6, API047, DEC19, DEC87: found, close or reopen one wanted request of the session member.';
grant execute on function app.transition_wanted(uuid, text, integer) to souq_web;

-- 5a. API042 (FR25, DEC84, DEC87, RL04, TC11). Public: a guest reads it; RL04 is counted by the
-- server before this read. Shown: active now (expires_at in the future), not hidden by
-- moderation, of a requester neither hidden nor deleted. Filters intersect: category, an active
-- meeting point, urgent (true: urgent only, false: not urgent).
-- The query, as app.market_listings (DEC84, DEC87): tier 1 "exact" (every word in the search
-- copy, or the query without spaces in the copy without spaces), tier 2 "close" (word_similarity
-- at least 0.5); no query: every row is tier 1. Order: tier, newest, id. The cursor is the last
-- row's (tier, created_at as text, id).
create function app.wanted_list(
  p_query text,
  p_category public.category_key,
  p_location uuid,
  p_urgent boolean,
  p_after_tier smallint,
  p_after_value text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  wanted_id uuid,
  title text,
  description text,
  category_id uuid,
  category_key public.category_key,
  category_label_ar text,
  category_label_en text,
  location_id uuid,
  location_key text,
  location_kind public.meeting_point_kind,
  location_label_ar text,
  location_label_en text,
  budget_minor integer,
  urgent boolean,
  status public.wanted_status,
  requester_student_badge boolean,
  created_at timestamptz,
  created_key text,
  match_tier smallint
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
  if p_location is not null
    and not exists (select 1 from public.meeting_point m where m.id = p_location and m.is_active) then
    perform app.raise_api_error('BAD_REQUEST', 'location', 'unavailable');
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
         m.id, m.key, m.kind, m.label_ar, m.label_en,
         r.budget_minor, r.urgent, r.status,
         false,
         r.created_at, r.created_at::text,
         t.tier
    from public.wanted_request r
    join public.profile p on p.id = r.requester_id
    join public.category c on c.id = r.category_id
    left join public.meeting_point m on m.id = r.location_id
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
     and (p_location is null or r.location_id = p_location)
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
comment on function app.wanted_list(text, public.category_key, uuid, boolean, smallint, text, uuid, integer) is
  'Task 4.6, API042, DEC87: public wanted cards with match tier, filters and keyset order.';
grant execute on function app.wanted_list(text, public.category_key, uuid, boolean, smallint, text, uuid, integer) to souq_web;

-- 5b. API043 (FR25, owner item 1, TC11): one public request with its requester and what the
-- reader may do, or no row (the generic 404). The status is the state now (a found or closed
-- request keeps its page). The requester fields of later tasks are fixed values: the student
-- badge is false until task 7.6 and the rating count 0 until task 6.2.
-- Capabilities (ListingCapabilities), the first reason that applies: sign_in_required (a guest),
-- own_content (the requester), account_restricted, context_closed (found or closed); then, for an
-- offer only, no_budget (null) and free_item (zero). Blocks (5.7) and a pending offer (5.5) are
-- added by those tasks.
create function app.public_wanted(p_id uuid)
returns table (
  wanted_id uuid,
  title text,
  description text,
  category_id uuid,
  category_key public.category_key,
  category_label_ar text,
  category_label_en text,
  location_id uuid,
  location_key text,
  location_kind public.meeting_point_kind,
  location_label_ar text,
  location_label_en text,
  budget_minor integer,
  urgent boolean,
  status public.wanted_status,
  created_at timestamptz,
  requester_id uuid,
  requester_display_name text,
  requester_college_id uuid,
  requester_college_key text,
  requester_college_label_ar text,
  requester_college_label_en text,
  requester_joined_at timestamptz,
  requester_student_badge boolean,
  requester_rating_count integer,
  can_contact boolean,
  can_offer boolean,
  disabled_reason text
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
         m.id, m.key, m.kind, m.label_ar, m.label_en,
         r.budget_minor, r.urgent, s.status, r.created_at,
         p.id, p.display_name,
         g.id, g.key, g.label_ar, g.label_en,
         p.joined_at, false, 0,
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
    left join public.meeting_point m on m.id = r.location_id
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
  'Task 4.6, API043: a public wanted request, its requester and the reader''s capabilities, or no row.';
grant execute on function app.public_wanted(uuid) to souq_web;

-- 5c. API045 to API047's answer (OwnerWanted) and the edit page: the session member's own request,
-- or no row. Every lifecycle column is the state now (DEC87): an active request past expires_at
-- reads closed, expired, closed and first closed at expires_at. reopen_available_until is
-- app.wanted_reopen_deadline() while it is still ahead and the request is not hidden, else null.
create function app.owner_wanted(p_id uuid)
returns table (
  wanted_id uuid,
  title text,
  description text,
  category_id uuid,
  category_key public.category_key,
  category_label_ar text,
  category_label_en text,
  location_id uuid,
  location_key text,
  location_kind public.meeting_point_kind,
  location_label_ar text,
  location_label_en text,
  budget_minor integer,
  urgent boolean,
  status public.wanted_status,
  closed_reason public.wanted_closed_reason,
  first_closed_at timestamptz,
  closed_at timestamptz,
  reopen_count smallint,
  expires_at timestamptz,
  reopen_available_until timestamptz,
  moderation_hidden boolean,
  version integer,
  created_at timestamptz,
  updated_at timestamptz,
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
         o.category_label_en, o.location_id, o.location_key, o.location_kind, o.location_label_ar,
         o.location_label_en, o.budget_minor, o.urgent, o.status, o.closed_reason,
         o.first_closed_at, o.closed_at, o.reopen_count, o.expires_at, o.reopen_available_until,
         o.moderation_hidden, o.version, o.created_at, o.updated_at, o.sort_key
    from app.owner_wanted_rows(v_member, p_id, null, null, null, 1) o;
end;
$$;

-- The owner rows of 5c and 5d. Internal, no grant: its callers check the session first.
-- p_id: one request; else p_status (the state now) with the cursor (sort_key, id) and the limit.
-- sort_key is the tab's time as text, to the microsecond: created_at for active, the closure for
-- found and closed.
create function app.owner_wanted_rows(
  p_member uuid,
  p_id uuid,
  p_status public.wanted_status,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  wanted_id uuid,
  title text,
  description text,
  category_id uuid,
  category_key public.category_key,
  category_label_ar text,
  category_label_en text,
  location_id uuid,
  location_key text,
  location_kind public.meeting_point_kind,
  location_label_ar text,
  location_label_en text,
  budget_minor integer,
  urgent boolean,
  status public.wanted_status,
  closed_reason public.wanted_closed_reason,
  first_closed_at timestamptz,
  closed_at timestamptz,
  reopen_count smallint,
  expires_at timestamptz,
  reopen_available_until timestamptz,
  moderation_hidden boolean,
  version integer,
  created_at timestamptz,
  updated_at timestamptz,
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
         m.id, m.key, m.kind, m.label_ar, m.label_en,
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
    left join public.meeting_point m on m.id = r.location_id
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
  'Task 4.6: the owner rows of app.owner_wanted() and app.my_wanted(), the state now (internal).';

comment on function app.owner_wanted(uuid) is
  'Task 4.6, API045 to API047: the session member''s own wanted request (OwnerWanted), or no row.';
grant execute on function app.owner_wanted(uuid) to souq_web;

-- 5d. API044 (FR27, UC09): one status tab of the session member's own requests, by the state now,
-- newest first by the tab's time (created_at for active, the closure for found and closed), then
-- the id. A request hidden by moderation stays in its tab with moderation_hidden.
create function app.my_wanted(
  p_status public.wanted_status,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  wanted_id uuid,
  title text,
  description text,
  category_id uuid,
  category_key public.category_key,
  category_label_ar text,
  category_label_en text,
  location_id uuid,
  location_key text,
  location_kind public.meeting_point_kind,
  location_label_ar text,
  location_label_en text,
  budget_minor integer,
  urgent boolean,
  status public.wanted_status,
  closed_reason public.wanted_closed_reason,
  first_closed_at timestamptz,
  closed_at timestamptz,
  reopen_count smallint,
  expires_at timestamptz,
  reopen_available_until timestamptz,
  moderation_hidden boolean,
  version integer,
  created_at timestamptz,
  updated_at timestamptz,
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
         o.category_label_en, o.location_id, o.location_key, o.location_kind, o.location_label_ar,
         o.location_label_en, o.budget_minor, o.urgent, o.status, o.closed_reason,
         o.first_closed_at, o.closed_at, o.reopen_count, o.expires_at, o.reopen_available_until,
         o.moderation_hidden, o.version, o.created_at, o.updated_at, o.sort_key
    from app.owner_wanted_rows(v_member, null, p_status, p_after_key, p_after_id, p_limit) o;
end;
$$;
comment on function app.my_wanted(public.wanted_status, text, uuid, integer) is
  'Task 4.6, API044: one status tab of the session member''s own wanted requests, newest first.';
grant execute on function app.my_wanted(public.wanted_status, text, uuid, integer) to souq_web;

-- 6. wanted.expire (BR37, DEC71, DEC87): closes, a batch at a time, the active requests whose end
-- has come, with expired as the reason and expires_at as their closure (the first one if they were
-- never closed), and notifies each requester in-app (dedupe key per request and end, so a request
-- that expires again after its reopening gets a second notice). Rows locked by an owner's action
-- are skipped and taken by the next run. A repeated run finds nothing left to close. Returns the
-- number closed.
create function app.expire_wanted_requests(p_limit integer)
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
    select w.id, w.requester_id, w.expires_at
      from public.wanted_request w
     where w.status = 'active' and w.expires_at <= v_now
     order by w.expires_at, w.id
     limit p_limit
       for update skip locked
  loop
    update public.wanted_request w
       set status = 'closed',
           closed_reason = 'expired',
           closed_at = w.expires_at,
           first_closed_at = coalesce(w.first_closed_at, w.expires_at),
           version = w.version + 1,
           updated_at = v_now
     where w.id = v_row.id;
    perform app.notify(
      v_row.requester_id,
      'wanted.expired',
      'wanted',
      v_row.id,
      'wanted.expired:' || v_row.id::text || ':' || pg_catalog.to_char(v_row.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function app.expire_wanted_requests(integer) is
  'Task 4.6, BR37, DEC87: closes the wanted requests whose end has come, one batch (wanted.expire).';
grant execute on function app.expire_wanted_requests(integer) to souq_worker;
