-- Task 4.7 (plan/task-4.7.md): the public profile and the avatar. FR14, UC04, FR61, DEC54, DEC88,
-- RET01, NFR14, API015 to API019, TC05, TC75, TC80.
--  1. profile.avatar_id: the member's current avatar (an avatar-purpose image, TC75).
--  2. app.update_profile(): a new version with the TC75 rules for avatar_id (API016).
--  3. app.me(): the avatar of API015.
--  4. avatar.publish (DEC88 item b): the public copies of an avatar follow the profile. Worker
--     entry points, and a trigger when the profile is hidden or shown again.
--  5. media.cleanup's safety net: a deleted image's public copies are removed too.
--  6. Public reads: app.public_profile() (API017), app.profile_listings() (API018),
--     app.profile_wanted() (DEC88 item a), and new versions of app.public_listing() and
--     app.public_wanted() with the avatar of the seller or requester.

-- 1. The current avatar. No cascade (RET06: nothing cascades from a deleted account). Not in the
-- browser's column grants: the server reads the profile through app functions (DEC77).
alter table public.profile add column avatar_id uuid references public.media_asset (id);
create index profile_avatar on public.profile (avatar_id) where avatar_id is not null;

-- API018's pages: a seller's public listings, newest first (active) or last sold first (sold).
create index listing_profile_active on public.listing (seller_id, created_at desc, id desc)
  where status = 'active' and moderation_hidden_at is null;
create index listing_profile_sold on public.listing (seller_id, sold_at desc, id desc)
  where status = 'sold' and moderation_hidden_at is null;

-- Internal: a profile the public may see (not hidden: suspended, banned or awaiting deletion,
-- DEC41; not deleted). DEC88 item c: anything else is the generic 404. No grant.
create function app.public_profile_visible(p_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.profile p
     where p.id = p_id and not p.hidden_from_public and p.deleted_at is null
  )
$$;
comment on function app.public_profile_visible(uuid) is
  'Task 4.7, DEC88: whether the public may read a profile (not hidden, not deleted).';

-- Internal: whether an image may have public copies as an avatar now (DEC54, DEC88): the current
-- avatar of a profile the public may see, ready. No grant.
create function app.avatar_public_eligible(p_media uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.profile p
      join public.media_asset a on a.id = p.avatar_id
     where p.avatar_id = p_media
       and not p.hidden_from_public
       and p.deleted_at is null
       and a.purpose = 'avatar'
       and a.status = 'ready'
  )
$$;
comment on function app.avatar_public_eligible(uuid) is
  'Task 4.7, DEC88: the current avatar of a visible profile, which may have public copies.';

-- Internal: the avatar the public sees of a profile, or null (the initial fallback): the current
-- avatar of a visible profile whose three public copies exist (avatar.publish has run). No grant.
create function app.public_avatar(p_profile uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select p.avatar_id
    from public.profile p
   where p.id = p_profile
     and p.avatar_id is not null
     and not p.hidden_from_public
     and p.deleted_at is null
     and (select pg_catalog.count(*)
            from public.media_derivative d
           where d.media_id = p.avatar_id
             and d.visibility = 'public'
             and d.deleted_at is null
             and d.variant in ('w150', 'w600', 'w1200')) = 3
$$;
comment on function app.public_avatar(uuid) is
  'Task 4.7, DEC54, DEC88: the avatar with public copies of a visible profile, or null.';

-- 2. API016 (FR49, FR61, TC21, TC65, TC75). Task 3.5's function, with avatar_id:
--  - null removes the avatar; an id must be the member's own avatar-purpose image, ready, and
--    unattached (expires_at in the future) unless it is the current one. Unknown, another
--    member's, another purpose, attached, rejected, deleted or expired is MEDIA_INVALID; not
--    processed yet is MEDIA_NOT_READY (the codes of API034's images). Another member's image and
--    an unknown id give the same answer.
--  - Lock order: account_control (app.assert_active_member), the profile FOR UPDATE, then the
--    images in id order, as app.publish_listing does.
--  - The new image is attached (expires_at null); the old one is detached: detached_at now and
--    expires_at in 24 hours (RET01, DEC88), so media.cleanup deletes its files.
--  - avatar.publish is queued in the same transaction, keyed by the new version (DEC71), with
--    the detached image, so its public copies go (DEC88 item b).
--  - DEC78 counts an avatar change like any other change (owner item h).
create or replace function app.update_profile(p_expected_version integer, p_patch jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text;
  v_college uuid;
  v_avatar uuid;
  v_version integer;
  v_new_name text;
  v_new_college uuid;
  v_new_avatar uuid;
  v_text text;
  v_now timestamptz := app.app_now();
  v_row record;
  v_fields text[] := array[]::text[];
begin
  v_id := app.assert_active_member();

  if p_expected_version is null or p_expected_version < 1
    or p_patch is null or pg_catalog.jsonb_typeof(p_patch) <> 'object'
    or exists (
      select 1
        from pg_catalog.jsonb_object_keys(p_patch) k
       where k not in ('display_name', 'college_id', 'avatar_id', 'locale')
    ) then
    perform app.raise_api_error('BAD_REQUEST');
  end if;

  select p.display_name, p.college_id, p.avatar_id, p.version
    into v_name, v_college, v_avatar, v_version
    from public.profile p
   where p.id = v_id
     for update;
  if not found then
    perform app.raise_api_error('UNAUTHENTICATED');
  end if;
  if v_version <> p_expected_version then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  v_new_name := v_name;
  if p_patch ? 'display_name' then
    if pg_catalog.jsonb_typeof(p_patch -> 'display_name') <> 'string' then
      perform app.raise_api_error('BAD_REQUEST');
    end if;
    v_new_name := app.normalize_text(p_patch ->> 'display_name');
    if v_new_name = '' then
      perform app.raise_api_error('VALIDATION_FAILED', 'display_name', 'required');
    elsif v_new_name ~ U&'[!0001-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
      perform app.raise_api_error('VALIDATION_FAILED', 'display_name', 'invalid_format');
    elsif pg_catalog.char_length(v_new_name) < 2 then
      perform app.raise_api_error('VALIDATION_FAILED', 'display_name', 'too_small');
    elsif pg_catalog.char_length(v_new_name) > 50 then
      perform app.raise_api_error('VALIDATION_FAILED', 'display_name', 'too_big');
    end if;
  end if;

  v_new_college := v_college;
  if p_patch ? 'college_id' then
    if pg_catalog.jsonb_typeof(p_patch -> 'college_id') = 'null' then
      v_new_college := null;
    elsif pg_catalog.jsonb_typeof(p_patch -> 'college_id') <> 'string' then
      perform app.raise_api_error('BAD_REQUEST');
    else
      v_text := p_patch ->> 'college_id';
      if v_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
        perform app.raise_api_error('VALIDATION_FAILED', 'college_id', 'invalid_format');
      end if;
      v_new_college := v_text::uuid;
      if v_new_college is distinct from v_college and not exists (
        select 1 from public.college c where c.id = v_new_college and c.is_active
      ) then
        perform app.raise_api_error('VALIDATION_FAILED', 'college_id', 'unknown');
      end if;
    end if;
  end if;

  v_new_avatar := v_avatar;
  if p_patch ? 'avatar_id' then
    if pg_catalog.jsonb_typeof(p_patch -> 'avatar_id') = 'null' then
      v_new_avatar := null;
    elsif pg_catalog.jsonb_typeof(p_patch -> 'avatar_id') <> 'string' then
      perform app.raise_api_error('BAD_REQUEST');
    else
      v_text := p_patch ->> 'avatar_id';
      if v_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
        perform app.raise_api_error('VALIDATION_FAILED', 'avatar_id', 'invalid_format');
      end if;
      v_new_avatar := v_text::uuid;
    end if;
  end if;

  if p_patch ? 'locale' and (p_patch -> 'locale') is distinct from '"ar"'::jsonb then
    perform app.raise_api_error('VALIDATION_FAILED', 'locale', 'invalid_value');
  end if;

  if v_new_avatar is distinct from v_avatar then
    -- The new and the old image, locked in id order.
    perform 1 from public.media_asset a
     where a.id in (v_new_avatar, v_avatar)
     order by a.id
       for update;
    if v_new_avatar is not null then
      select a.owner_id, a.purpose, a.status, a.expires_at
        into v_row
        from public.media_asset a
       where a.id = v_new_avatar;
      if not found
        or v_row.owner_id <> v_id
        or v_row.purpose <> 'avatar'
        or v_row.expires_at is null
        or v_row.status in ('rejected', 'deleted')
        or v_row.expires_at <= v_now then
        perform app.raise_api_error('MEDIA_INVALID', 'avatar_id', 'invalid');
      elsif v_row.status <> 'ready' then
        perform app.raise_api_error('MEDIA_NOT_READY', 'avatar_id', 'not_ready');
      end if;
    end if;
  end if;

  if v_new_name is distinct from v_name then
    v_fields := v_fields || 'display_name'::text;
  end if;
  if v_new_college is distinct from v_college then
    v_fields := v_fields || 'college_id'::text;
  end if;
  if v_new_avatar is distinct from v_avatar then
    v_fields := v_fields || 'avatar_id'::text;
  end if;
  if pg_catalog.cardinality(v_fields) = 0 then
    return v_version;
  end if;

  perform app.rate_limit_take(
    'DEC78:hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_id::text, 'UTF8')),
    10,
    '1 hour'
  );

  if v_new_avatar is distinct from v_avatar then
    if v_new_avatar is not null then
      update public.media_asset a
         set expires_at = null, detached_at = null, version = a.version + 1, updated_at = v_now
       where a.id = v_new_avatar;
    end if;
    if v_avatar is not null then
      update public.media_asset a
         set detached_at = v_now,
             expires_at = v_now + interval '24 hours',
             version = a.version + 1,
             updated_at = v_now
       where a.id = v_avatar
         and a.status <> 'deleted';
    end if;
  end if;

  update public.profile p
     set display_name = v_new_name,
         college_id = v_new_college,
         avatar_id = v_new_avatar,
         version = p.version + 1,
         updated_at = v_now
   where p.id = v_id
  returning p.version into v_version;

  if v_new_avatar is distinct from v_avatar then
    perform app.enqueue_job(
      'avatar.publish',
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'profile_id', v_id,
        'detached_media_id', v_avatar
      )),
      'avatar.publish:' || v_id::text || ':' || v_version::text
    );
  end if;

  perform app.audit(
    'profile.update',
    'profile',
    v_id,
    null,
    pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields))
  );
  return v_version;
end;
$$;
comment on function app.update_profile(integer, jsonb) is
  'Tasks 3.5 and 4.7, API016, DEC78, TC75: the member''s permitted profile fields, with expected_version.';

-- 3. API015: as in task 3.6, with the avatar. avatar_media_id: the avatar whose public copies
-- exist (the URL is built from it), else null. avatar_pending: an avatar is set but its public
-- copies are not there yet («الصورة قيد التجهيز» for its owner, DEC88). The columns change, so
-- the function is dropped and created again; its key in the read matrix stays app.me().
drop function app.me();
create function app.me()
returns table (
  user_id uuid,
  email text,
  email_confirmed boolean,
  pending_email text,
  display_name text,
  college_id uuid,
  college_key text,
  college_label_ar text,
  college_label_en text,
  avatar_media_id uuid,
  avatar_pending boolean,
  locale public.app_locale,
  joined_at timestamptz,
  account_status public.account_status,
  suspended_until timestamptz,
  deletion_requested_at timestamptz,
  restricted boolean,
  terms_acknowledged boolean,
  roles public.app_role[],
  mfa_enrolled boolean,
  email_offers boolean,
  email_meetups boolean,
  email_deals boolean,
  email_reviews boolean,
  email_reports boolean,
  preferences_version integer,
  version integer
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
    n.meetups,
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
  'Tasks 3.5, 3.6 and 4.7, API015, DEC58, DEC77: the private account fields of this session''s member.';
grant execute on function app.me() to souq_web;

-- 4. avatar.publish (DEC54, DEC88 item b, SEC08, DEC71): the sync of a member's avatar copies in
-- media-public, as media.publish does for a listing (task 4.4). Queued by API016 when the avatar
-- changes (with the detached image), and by the trigger below when the profile is hidden or
-- shown again. Order in the worker (apps/worker/src/jobs/avatar.publish.ts):
--  1. app.avatar_unpublish_files(): the fixed keys of the member's avatars in scope that are not
--     eligible (the current one, the detached one, and any with live public rows).
--  2. The worker removes them (a missing file is a success).
--  3. app.avatar_unpublished() with the images removed: their public rows are marked deleted,
--     and the keys of any that became eligible meanwhile come back, to copy again.
--  4. app.avatar_publish_files() and app.avatar_published(): copy the current avatar's w150,
--     w600 and w1200 if it is eligible, then record them under the profile's lock, or list the
--     copies to remove again if the profile changed meanwhile. The master is never copied.

-- 4a. Step 1.
create function app.avatar_unpublish_files(p_profile uuid, p_detached uuid)
returns table (media_id uuid, object_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.media_id, d.object_key
    from public.media_derivative d
    join public.media_asset a on a.id = d.media_id
   where a.owner_id = p_profile
     and a.purpose = 'avatar'
     and d.visibility = 'private'
     and d.variant in ('w150', 'w600', 'w1200')
     and (a.id = p_detached
          or a.id = (select p.avatar_id from public.profile p where p.id = p_profile)
          or exists (
            select 1 from public.media_derivative x
             where x.media_id = a.id and x.visibility = 'public' and x.deleted_at is null
          ))
     and not app.avatar_public_eligible(a.id)
   order by d.object_key
$$;
comment on function app.avatar_unpublish_files(uuid, uuid) is
  'Task 4.7, DEC88: the public avatar copies avatar.publish removes for a member.';
grant execute on function app.avatar_unpublish_files(uuid, uuid) to souq_worker;

-- 4b. Step 3, with the images whose keys step 2 removed, under their locks (id order).
create function app.avatar_unpublished(p_removed uuid[])
returns table (object_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_scope uuid[] := coalesce(p_removed, '{}'::uuid[]);
begin
  perform 1 from public.media_asset a where a.id = any (v_scope) order by a.id for share;

  update public.media_derivative d
     set deleted_at = app.app_now()
   where d.media_id = any (v_scope)
     and d.visibility = 'public'
     and d.deleted_at is null
     and not app.avatar_public_eligible(d.media_id);

  return query
  select d.object_key
    from public.media_derivative d
   where d.media_id = any (v_scope)
     and d.visibility = 'private'
     and d.deleted_at is null
     and d.variant in ('w150', 'w600', 'w1200')
     and app.avatar_public_eligible(d.media_id)
     and exists (
       select 1 from public.media_derivative p
        where p.media_id = d.media_id
          and p.variant = d.variant
          and p.visibility = 'public'
          and p.deleted_at is null
     )
   order by d.object_key;
end;
$$;
comment on function app.avatar_unpublished(uuid[]) is
  'Task 4.7, DEC88, DEC71: marks removed avatar copies, and lists eligible ones to copy again.';
grant execute on function app.avatar_unpublished(uuid[]) to souq_worker;

-- 4c. Step 4, the files: the current avatar's private variants, if it is eligible.
create function app.avatar_publish_files(p_profile uuid)
returns table (media_id uuid, object_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.media_id, d.object_key
    from public.profile p
    join public.media_derivative d on d.media_id = p.avatar_id
   where p.id = p_profile
     and app.avatar_public_eligible(p.avatar_id)
     and d.visibility = 'private'
     and d.deleted_at is null
     and d.variant in ('w150', 'w600', 'w1200')
   order by d.variant
$$;
comment on function app.avatar_publish_files(uuid) is
  'Task 4.7, DEC54, DEC88: the private variants avatar.publish copies to media-public.';
grant execute on function app.avatar_publish_files(uuid) to souq_worker;

-- 4d. Step 4, the record: under the profile's lock, the copied image is checked again. Still
-- eligible: one public row per variant (reviving a removed one), nothing comes back. No longer
-- eligible: nothing is recorded, and the keys of its copies without a live public row come back
-- for the worker to remove.
create function app.avatar_published(p_profile uuid, p_media uuid)
returns table (object_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profile p where p.id = p_profile for share;

  if app.avatar_public_eligible(p_media)
    and exists (select 1 from public.profile p where p.id = p_profile and p.avatar_id = p_media) then
    insert into public.media_derivative
      (media_id, variant, visibility, bucket, object_key, bytes, sha256, width, height, created_at)
    select d.media_id, d.variant, 'public', 'media-public', d.object_key, d.bytes, d.sha256,
           d.width, d.height, app.app_now()
      from public.media_derivative d
     where d.media_id = p_media
       and d.visibility = 'private'
       and d.deleted_at is null
       and d.variant in ('w150', 'w600', 'w1200')
    on conflict (media_id, variant, visibility) do update
      set deleted_at = null,
          bytes = excluded.bytes,
          sha256 = excluded.sha256,
          width = excluded.width,
          height = excluded.height,
          created_at = excluded.created_at
      where public.media_derivative.deleted_at is not null;
    return;
  end if;

  return query
  select d.object_key
    from public.media_derivative d
   where d.media_id = p_media
     and d.visibility = 'private'
     and d.variant in ('w150', 'w600', 'w1200')
     and not exists (
       select 1 from public.media_derivative p
        where p.media_id = d.media_id
          and p.variant = d.variant
          and p.visibility = 'public'
          and p.deleted_at is null
     )
   order by d.object_key;
end;
$$;
comment on function app.avatar_published(uuid, uuid) is
  'Task 4.7, DEC88, DEC71: records an eligible avatar''s public copies, or lists the copies to remove.';
grant execute on function app.avatar_published(uuid, uuid) to souq_worker;

-- 4e. DEC88 item b: hiding a profile (suspension, ban, deletion request, tasks 3.7 and 7.4) or
-- showing it again queues the sync, so the avatar's public copies go and come back. One job per
-- transaction that changes it (the dedupe key carries the transaction id). Task 8.1's purge sets
-- deleted_at, which queues it too. SECURITY DEFINER with no grant: it fires for Supabase Auth's
-- own role as well.
create function app.queue_avatar_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.enqueue_job(
    'avatar.publish',
    pg_catalog.jsonb_build_object('profile_id', new.id),
    'avatar.publish:' || new.id::text || ':visibility:' || pg_catalog.pg_current_xact_id()::text
  );
  return null;
end;
$$;
comment on function app.queue_avatar_sync() is
  'Task 4.7, DEC88: queues avatar.publish when a profile with an avatar is hidden or shown again.';
create trigger profile_avatar_visibility
  after update of hidden_from_public, deleted_at on public.profile
  for each row
  when (new.avatar_id is not null
        and (old.hidden_from_public is distinct from new.hidden_from_public
             or old.deleted_at is distinct from new.deleted_at))
  execute function app.queue_avatar_sync();

-- 5. media.cleanup's safety net (DEC88 item b): a deleted image (RET01) whose public copies are
-- still recorded, because a sync failed or never ran. The worker removes the public keys, then
-- records them. Each call handles at most p_limit images; the next run continues.
create function app.media_public_leftovers(p_limit integer)
returns table (media_id uuid, object_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.media_id, d.object_key
    from public.media_derivative d
   where d.visibility = 'public'
     and d.deleted_at is null
     and d.media_id in (
       select a.id
         from public.media_asset a
        where a.status = 'deleted'
          and exists (
            select 1 from public.media_derivative x
             where x.media_id = a.id and x.visibility = 'public' and x.deleted_at is null
          )
        order by a.id
        limit pg_catalog.int4larger(pg_catalog.int4smaller(coalesce(p_limit, 100), 500), 1)
     )
   order by d.object_key
$$;
comment on function app.media_public_leftovers(integer) is
  'Task 4.7, DEC88, RET01: the public copies of deleted images, for media.cleanup to remove.';
grant execute on function app.media_public_leftovers(integer) to souq_worker;

create function app.media_public_removed(p_media uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.media_derivative d
     set deleted_at = app.app_now()
   where d.media_id = any (coalesce(p_media, '{}'::uuid[]))
     and d.visibility = 'public'
     and d.deleted_at is null
     and exists (
       select 1 from public.media_asset a where a.id = d.media_id and a.status = 'deleted'
     );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function app.media_public_removed(uuid[]) is
  'Task 4.7, DEC88, DEC71: records the public copies of deleted images media.cleanup removed.';
grant execute on function app.media_public_removed(uuid[]) to souq_worker;

-- 6a. API017 (FR14, UC04, TC05, TC80): a public profile, or no row (the generic 404, DEC88 item
-- c). The college keeps its label when deactivated (TC80). The fields of later tasks are fixed:
-- the student badge is false until 7.6, the rating count 0 («بائع جديد») until 6.2. The counts
-- of the tabs (owner item e): active and sold listings the public may see, and active requests.
create function app.public_profile(p_id uuid)
returns table (
  profile_id uuid,
  display_name text,
  college_id uuid,
  college_key text,
  college_label_ar text,
  college_label_en text,
  joined_at timestamptz,
  avatar_media_id uuid,
  student_badge boolean,
  rating_count integer,
  active_count integer,
  sold_count integer,
  wanted_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
begin
  if not app.public_profile_visible(p_id) then
    return;
  end if;

  return query
  select p.id, p.display_name,
         g.id, g.key, g.label_ar, g.label_en,
         p.joined_at,
         app.public_avatar(p.id),
         false, 0,
         (select pg_catalog.count(*)::integer from public.listing l
           where l.seller_id = p.id and l.status = 'active' and l.moderation_hidden_at is null),
         (select pg_catalog.count(*)::integer from public.listing l
           where l.seller_id = p.id and l.status = 'sold' and l.moderation_hidden_at is null),
         (select pg_catalog.count(*)::integer from public.wanted_request r
           where r.requester_id = p.id
             and r.status = 'active'
             and r.expires_at > v_now
             and r.moderation_hidden_at is null)
    from public.profile p
    left join public.college g on g.id = p.college_id
   where p.id = p_id;
end;
$$;
comment on function app.public_profile(uuid) is
  'Task 4.7, API017, DEC88: a public profile with its tab counts, or no row.';
grant execute on function app.public_profile(uuid) to souq_web;

-- 6b. API018 (FR14, NFR14, TC80): one page of a visible profile's public listings, with the card
-- columns of app.market_listings(). active: newest first (created_at desc, id desc); sold: last
-- sold first (sold_at desc, id desc, owner item f). The cursor is the last row's (value as text,
-- id). No row for a profile the public may not see (the server answers 404 from
-- app.public_profile in the same transaction).
create function app.profile_listings(
  p_profile uuid,
  p_status public.listing_status,
  p_after_value text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  listing_id uuid,
  title text,
  price_minor integer,
  is_negotiable boolean,
  condition public.item_condition,
  category_id uuid,
  category_key public.category_key,
  category_label_ar text,
  category_label_en text,
  location_id uuid,
  location_key text,
  location_kind public.meeting_point_kind,
  location_label_ar text,
  location_label_en text,
  status public.listing_status,
  seller_student_badge boolean,
  created_at timestamptz,
  sort_key text,
  primary_media_id uuid,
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
         m.id, m.key, m.kind, m.label_ar, m.label_en,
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
    left join public.meeting_point m on m.id = l.location_id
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
  'Task 4.7, API018: a public profile''s active or sold listing cards in keyset order.';
grant execute on function app.profile_listings(uuid, public.listing_status, text, uuid, integer) to souq_web;

-- 6c. DEC88 item a: a visible profile's requests that are active now (DEC87: not past
-- expires_at), not hidden by moderation, newest first. At most 20 (the active cap, task 4.6),
-- so no cursor. The card columns of app.wanted_list() without the match tier.
create function app.profile_wanted(p_profile uuid)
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
  created_at timestamptz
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
         m.id, m.key, m.kind, m.label_ar, m.label_en,
         r.budget_minor, r.urgent, r.status,
         false,
         r.created_at
    from public.wanted_request r
    join public.category c on c.id = r.category_id
    left join public.meeting_point m on m.id = r.location_id
   where r.requester_id = p_profile
     and r.status = 'active'
     and r.expires_at > v_now
     and r.moderation_hidden_at is null
   order by r.created_at desc, r.id desc
   limit 20;
end;
$$;
comment on function app.profile_wanted(uuid) is
  'Task 4.7, DEC88: a public profile''s active wanted requests, newest first (at most 20).';
grant execute on function app.profile_wanted(uuid) to souq_web;

-- 6d. API032 (task 4.3's function) with the seller's avatar: app.public_avatar(), null for the
-- initial fallback. The columns change, so the function is dropped and created again; its key in
-- the read matrix stays app.public_listing(uuid). Otherwise unchanged.
drop function app.public_listing(uuid);
create function app.public_listing(p_id uuid)
returns table (
  listing_id uuid,
  title text,
  description text,
  price_minor integer,
  is_negotiable boolean,
  condition public.item_condition,
  category_id uuid,
  category_key public.category_key,
  category_label_ar text,
  category_label_en text,
  location_id uuid,
  location_key text,
  location_kind public.meeting_point_kind,
  location_label_ar text,
  location_label_en text,
  status public.listing_status,
  sold_at timestamptz,
  created_at timestamptz,
  seller_id uuid,
  seller_display_name text,
  seller_college_id uuid,
  seller_college_key text,
  seller_college_label_ar text,
  seller_college_label_en text,
  seller_joined_at timestamptz,
  seller_avatar_media_id uuid,
  seller_student_badge boolean,
  seller_rating_count integer,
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
         m.id, m.key, m.kind, m.label_ar, m.label_en,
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
    left join public.meeting_point m on m.id = l.location_id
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
  'Tasks 4.3 and 4.7, API032: a public listing, its seller and the reader''s capabilities, or no row.';
grant execute on function app.public_listing(uuid) to souq_web;

-- 6e. API043 (task 4.6's function) with the requester's avatar, the same way.
drop function app.public_wanted(uuid);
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
  requester_avatar_media_id uuid,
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
  'Tasks 4.6 and 4.7, API043: a public wanted request, its requester and the reader''s capabilities, or no row.';
grant execute on function app.public_wanted(uuid) to souq_web;
