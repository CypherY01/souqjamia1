-- Task 7.5 (plan/task-7.5.md, DEC115): content moderation for the owner and the moderator. API089,
-- API090, API116, API117, API118 (FR54, UC21 without appeals, BR17, BR27, BR36, SEC08, SEC09, RL12,
-- DEC108, DEC110 n, DEC112, DEC114, TC35, TC51, TC57, TC80), and the reserved names.
--  1. Names (DEC115 n and y): app.display_name_key, app.display_name_reserved and
--     app.display_name_system; signup and API016 refuse a reserved name, and API016 a name that
--     moderation removed from this member. An unchanged name is never checked again.
--  2. public.moderation_log: the removed name (staff only, purged by task 8.1), the target of the
--     two profile actions, and the index of a content's history.
--  3. Internal actions: app.unhide_content, app.reset_display_name, app.remove_avatar.
--  4. Entry points: app.moderate_content (API090, API116, API117) and app.moderate_profile (API118).
--  5. Reads (DEC77): app.admin_contents (API089 and the page's tabs), app.admin_content with its
--     reports and history; app.open_admin_content (content.viewed) and app.content_image_access
--     (content.image_viewed); app.moderatable_targets («راجع في الإدارة», DEC115 s);
--     app.my_hidden_content (the reason its owner was told, DEC115 w).
--  6. The two defects: app.deal_reviews_for gives a hidden review's subject no stars and no
--     comment (DEC115 t); app.decide_report closes a case whose content is hidden already without
--     a second action or notice (DEC115 d). With the two new decisions (DEC115 l).
--  7. The reads of tasks 7.3 and 7.4 with what the screens need, and app.my_notifications with the
--     destination of a content notice.
-- Privacy: the staff's reason and a removed name never go to a notice, an email, a log or the audit.

-- 1a. DEC115 n: a name as it is compared: DEC67's normalization, then letters and digits only.
create function app.display_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.regexp_replace(app.search_normalize(p_name), '[^[:alnum:]]+', '', 'g')
$$;
revoke all on function app.display_name_key(text) from public;

-- 1b. The names the site itself gives: «عضو سابق» and «عضو» with four digits. Internal.
create function app.display_name_system(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select app.display_name_key(p_name) = 'عضوسابق' or app.display_name_key(p_name) ~ '^عضو[0-9]{4}$'
$$;
revoke all on function app.display_name_system(text) from public;

-- 1c. DEC115 n: the reserved names. The whole name is compared, so a word inside another word or a
-- real name such as «مشرف العتيبي» is never refused; the site's own name is refused wherever its
-- two words follow each other. RESERVED_DISPLAY_NAMES in packages/domain/src/account/
-- reserved-names.ts lists the same names (tests/integration/reserved-names.test.ts compares them).
create function app.display_name_reserved(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select app.display_name_system(p_name)
      or (' ' || pg_catalog.regexp_replace(app.search_normalize(p_name), '[^[:alnum:]]+', ' ', 'g') || ' ')
           like '% سوق الجامعه %'
      or app.display_name_key(p_name) = any (array[
        'سوقالجامعه', 'souqjamia', 'souqaljamia', 'souqjamia1', 'souqjamia1com',
        'اداره', 'الاداره', 'ادارهالموقع', 'ادارهالسوق', 'فريقالاداره', 'فريقالموقع',
        'المدير', 'مديرالموقع', 'مالكالموقع', 'صاحبالموقع',
        'المشرف', 'المشرفه', 'المشرفون', 'الاشراف', 'مشرفالموقع', 'مشرفهالموقع', 'فريقالاشراف',
        'الدعم', 'الدعمالفني', 'دعمفني', 'دعمالموقع', 'فريقالدعم', 'خدمهالعملاء',
        'admin', 'admins', 'administrator', 'administration', 'siteadmin', 'adminteam',
        'moderator', 'moderators', 'sitemoderator', 'moderationteam',
        'support', 'supportteam', 'techsupport', 'technicalsupport', 'customersupport',
        'customerservice'
      ])
$$;
comment on function app.display_name_reserved(text) is
  'Task 7.5, DEC115 n: whether a display name suggests the site or its administration, or is one the site gives.';
revoke all on function app.display_name_reserved(text) from public;

-- 2.
alter table public.moderation_log
  -- DEC115 y: the name an action removed, for the staff and API016's refusal; task 8.1 clears it.
  add column previous_name text,
  add constraint moderation_log_previous_name check (
    previous_name is null or action = 'reset_display_name'
  );
alter table public.moderation_log drop constraint moderation_log_target_fits;
alter table public.moderation_log
  add constraint moderation_log_target_fits check (
    case action::text
      when 'hide_content' then target_type in ('listing', 'wanted', 'review')
      when 'unhide_content' then target_type in ('listing', 'wanted', 'review')
      when 'warning' then target_type = 'user'
      when 'suspend' then target_type = 'user'
      when 'unsuspend' then target_type = 'user'
      when 'ban' then target_type = 'user'
      when 'unban' then target_type = 'user'
      when 'reset_display_name' then target_type = 'user'
      when 'remove_avatar' then target_type = 'user'
      else true
    end
  );
create index moderation_log_target on public.moderation_log (target_type, target_id, created_at desc);
-- The hidden tab of each kind, last hidden first.
create index listing_hidden_list on public.listing (moderation_hidden_at desc, id desc)
  where moderation_hidden_at is not null;
create index wanted_hidden_list on public.wanted_request (moderation_hidden_at desc, id desc)
  where moderation_hidden_at is not null;
create index review_hidden_list on public.review (moderation_hidden_at desc, id desc)
  where moderation_hidden_at is not null;

insert into app.notification_event (event_type, email) values
  ('moderation.content_unhidden', 'none'),
  ('moderation.name_reset', 'none'),
  ('moderation.avatar_removed', 'none');

-- 1d. DEC115 y: a name moderation removed from this member. Internal.
create function app.display_name_removed(p_member uuid, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.moderation_log m
     where m.target_user_id = p_member
       and m.previous_name is not null
       and (app.search_normalize(m.previous_name) = app.search_normalize(p_name)
            or (app.display_name_key(p_name) <> ''
                and app.display_name_key(m.previous_name) = app.display_name_key(p_name)))
  )
$$;
revoke all on function app.display_name_removed(uuid, text) from public;

-- 1e. Signup (as task 3.2) refuses a reserved name.
create or replace function app.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_terms text := v_data ->> 'terms_version';
  v_privacy text := v_data ->> 'privacy_version';
  v_college_text text := nullif(v_data ->> 'college_id', '');
  v_college uuid;
begin
  -- DEC36: the acknowledged versions must be the ones in force at this moment.
  if v_terms is null or v_terms is distinct from app.current_policy_version('terms') then
    perform app.raise_api_error('VALIDATION_FAILED', 'terms_version', 'not_current');
  end if;
  if v_privacy is null or v_privacy is distinct from app.current_policy_version('privacy') then
    perform app.raise_api_error('VALIDATION_FAILED', 'privacy_version', 'not_current');
  end if;

  -- FR01, section 4.4: the college is optional; when given it must be an active one.
  if v_college_text is not null then
    if v_college_text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select c.id into v_college
        from public.college c
       where c.id = v_college_text::uuid
         and c.is_active;
    end if;
    if v_college is null then
      perform app.raise_api_error('VALIDATION_FAILED', 'college_id', 'unknown');
    end if;
  end if;

  -- DEC115 n: no name that suggests the site or its administration.
  if app.display_name_reserved(coalesce(v_data ->> 'display_name', '')) then
    perform app.raise_api_error('VALIDATION_FAILED', 'name', 'reserved');
  end if;

  begin
    insert into public.profile (id, auth_user_id, display_name, college_id)
    values (
      new.id,
      new.id,
      app.normalize_text(coalesce(v_data ->> 'display_name', '')),
      v_college
    );
  exception when check_violation then
    perform app.raise_api_error('VALIDATION_FAILED', 'name', 'invalid_format');
  end;
  insert into public.account_control (user_id) values (new.id);
  insert into public.notification_preference (user_id) values (new.id);
  insert into public.policy_acknowledgment (user_id, policy_type, policy_version)
  values (new.id, 'terms', v_terms), (new.id, 'privacy', v_privacy);
  return new;
end;
$$;

-- 1f. API016 (as task 4.7) refuses a reserved or a removed name when the name changes.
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
    -- DEC115 n and y: only a name that changes; an account keeps the name it has.
    if v_new_name is distinct from v_name then
      if app.display_name_reserved(v_new_name) then
        perform app.raise_api_error('VALIDATION_FAILED', 'display_name', 'reserved');
      elsif app.display_name_removed(v_id, v_new_name) then
        perform app.raise_api_error('VALIDATION_FAILED', 'display_name', 'removed');
      end if;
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

-- 3a. Shared small reads (internal). The owner, the state and the version of a listing, a request
-- or a review; a review only once shown, or hidden already (DEC108 a, DEC115 b).
create function app.moderated_content(p_type text, p_id uuid)
returns table (owner_id uuid, hidden_at timestamptz, version integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_type = 'listing' then
    return query select l.seller_id, l.moderation_hidden_at, l.version
      from public.listing l where l.id = p_id;
  elsif p_type = 'wanted' then
    return query select w.requester_id, w.moderation_hidden_at, w.version
      from public.wanted_request w where w.id = p_id;
  elsif p_type = 'review' then
    return query select r.author_id, r.moderation_hidden_at, r.version
      from public.review r
      join public.deal d on d.id = r.deal_id
     where r.id = p_id
       and (r.moderation_hidden_at is not null
            or app.review_shown(r.deal_id, r.author_id, d.completed_at, app.app_now()));
  end if;
end;
$$;
revoke all on function app.moderated_content(text, uuid) from public;

-- The hiding that runs now of a content (its last hide not reversed), or null. Internal.
create function app.running_hide(p_type text, p_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id from public.moderation_log m
   where m.target_type = p_type and m.target_id = p_id
     and m.action = 'hide_content' and m.reversed_at is null
   order by m.created_at desc, m.id desc
   limit 1
$$;
revoke all on function app.running_hide(text, uuid) from public;

-- DEC115 r: whether a deal waits on a listing or a request now (DEC106: a late one is over).
create function app.has_pending_deal(p_type text, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_type in ('listing', 'wanted') and exists (
    select 1 from public.deal d
     where ((p_type = 'listing' and d.listing_id = p_id) or (p_type = 'wanted' and d.wanted_id = p_id))
       and app.deal_status_at(d.status, d.expires_at, app.app_now()) = 'pending'
  )
$$;
revoke all on function app.has_pending_deal(text, uuid) from public;

-- DEC115 c: the content a staff member may see in the panel: their own (without any action), or
-- its owner's page is theirs to see (DEC114 a). Internal.
create function app.content_owner_visible(p_staff uuid, p_owner uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_owner = p_staff or app.admin_account_visible(p_staff, p_owner)
$$;
revoke all on function app.content_owner_visible(uuid, uuid) from public;

-- 3b. Lifting a hiding (internal, DEC115 h): the row FOR UPDATE; STATE_CONFLICT unless hidden, or
-- when its owner's account is deleted for good. The content comes back in its state now (a
-- request past its end is closed, DEC87); a listing's public copies are made again (SEC08). The
-- hiding gets reversed_at; the owner an in-app notice.
create function app.unhide_content(p_actor uuid, p_type text, p_id uuid, p_reason text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_owner uuid;
  v_hidden timestamptz;
  v_version integer;
  v_id uuid;
begin
  if p_type = 'listing' then
    select l.seller_id, l.moderation_hidden_at into v_owner, v_hidden
      from public.listing l where l.id = p_id for update;
  elsif p_type = 'wanted' then
    select w.requester_id, w.moderation_hidden_at into v_owner, v_hidden
      from public.wanted_request w where w.id = p_id for update;
  elsif p_type = 'review' then
    select r.author_id, r.moderation_hidden_at into v_owner, v_hidden
      from public.review r where r.id = p_id for update;
  else
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if v_owner is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_hidden is null or exists (
    select 1 from public.profile p where p.id = v_owner and p.deleted_at is not null
  ) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  if p_type = 'listing' then
    update public.listing l
       set moderation_hidden_at = null, version = l.version + 1, updated_at = v_now
     where l.id = p_id
    returning l.version into v_version;
    perform app.enqueue_job('media.publish', pg_catalog.jsonb_build_object('listing_id', p_id),
      'media.publish:' || p_id::text || ':' || v_version::text);
  elsif p_type = 'wanted' then
    update public.wanted_request w
       set moderation_hidden_at = null, version = w.version + 1, updated_at = v_now
     where w.id = p_id;
  else
    update public.review r
       set moderation_hidden_at = null, moderation_reason = null, version = r.version + 1
     where r.id = p_id;
  end if;

  update public.moderation_log m
     set reversed_at = v_now, version = m.version + 1
   where m.id = app.running_hide(p_type, p_id);
  insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
                                     reason, created_at)
  values (p_actor, 'unhide_content', p_type, p_id, v_owner, p_reason, v_now)
  returning id into v_id;
  perform app.notify(v_owner, 'moderation.content_unhidden', 'account', v_id,
    'moderation:' || v_id::text);
  return v_id;
end;
$$;
revoke all on function app.unhide_content(uuid, text, uuid, text) from public;

-- 3c. DEC115 y: the name becomes «عضو» with four random digits (internal, shared with the case).
-- The profile row FOR UPDATE; STATE_CONFLICT for a deleted member or a name the site gave already.
-- The removed name stays in the action for the staff and API016; the audit has the action only.
create function app.reset_display_name(
  p_actor uuid,
  p_user uuid,
  p_reason text,
  p_notice_reason public.report_reason,
  p_report uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_name text;
  v_deleted timestamptz;
  v_id uuid;
begin
  select p.display_name, p.deleted_at into v_name, v_deleted
    from public.profile p where p.id = p_user for update;
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_deleted is not null or app.display_name_system(v_name) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  update public.profile p
     set display_name = 'عضو ' || pg_catalog.lpad(
           pg_catalog.floor(pg_catalog.random() * 10000)::integer::text, 4, '0'),
         version = p.version + 1,
         updated_at = v_now
   where p.id = p_user;
  insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
                                     report_id, reason, notice_reason, previous_name, created_at)
  values (p_actor, 'reset_display_name', 'user', p_user, p_user, p_report, p_reason,
          p_notice_reason, v_name, v_now)
  returning id into v_id;
  perform app.audit('profile.name_reset', 'profile', p_user, v_id);
  perform app.notify(p_user, 'moderation.name_reset', 'account', v_id, 'moderation:' || v_id::text);
  return v_id;
end;
$$;
revoke all on function app.reset_display_name(uuid, uuid, text, public.report_reason, uuid) from public;

-- 3d. DEC115 k: the avatar goes (internal, shared with the case). The profile and the image FOR
-- UPDATE; STATE_CONFLICT for a deleted member or no avatar. The image is detached and expires now,
-- so API016 cannot attach it again (RET01's day does not apply); media.cleanup keeps it while it is
-- a report's evidence (RET05). avatar.publish removes the public copies.
create function app.remove_avatar(
  p_actor uuid,
  p_user uuid,
  p_reason text,
  p_notice_reason public.report_reason,
  p_report uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_avatar uuid;
  v_deleted timestamptz;
  v_version integer;
  v_id uuid;
begin
  select p.avatar_id, p.deleted_at into v_avatar, v_deleted
    from public.profile p where p.id = p_user for update;
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_deleted is not null or v_avatar is null then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  update public.media_asset a
     set detached_at = v_now, expires_at = v_now, version = a.version + 1, updated_at = v_now
   where a.id = v_avatar and a.status <> 'deleted';
  update public.profile p
     set avatar_id = null, version = p.version + 1, updated_at = v_now
   where p.id = p_user
  returning p.version into v_version;
  perform app.enqueue_job('avatar.publish',
    pg_catalog.jsonb_build_object('profile_id', p_user, 'detached_media_id', v_avatar),
    'avatar.publish:' || p_user::text || ':' || v_version::text);
  insert into public.moderation_log (actor_id, action, target_type, target_id, target_user_id,
                                     report_id, reason, notice_reason, created_at)
  values (p_actor, 'remove_avatar', 'user', p_user, p_user, p_report, p_reason, p_notice_reason, v_now)
  returning id into v_id;
  perform app.audit('profile.avatar_removed', 'profile', p_user, v_id);
  perform app.notify(p_user, 'moderation.avatar_removed', 'account', v_id, 'moderation:' || v_id::text);
  return v_id;
end;
$$;
revoke all on function app.remove_avatar(uuid, uuid, text, public.report_reason, uuid) from public;

-- 4a. API090, API116 and API117. Order:
--  1. app.staff_actor; the server checked the 5-minute reauthentication window (staff_reauth).
--  2. The input (BAD_REQUEST).
--  3. The content (NOT_FOUND; a review before it shows too); never one's own (SELF_ACTION); its
--     owner's page is the caller's to see (else NOT_FOUND, TC57); a moderator with an open report on
--     the owner or their content takes no action (FORBIDDEN, DEC115 c); the staff's reason; the
--     notice reason for a hiding, none for its lifting (DEC115 e).
--  4. The content row FOR UPDATE at the expected version (else STATE_CONFLICT); a hiding while an
--     open report the caller may review waits on it is STATE_CONFLICT: decided from its case
--     (DEC115 d); RL12.
--  5. The action (hidden already, or not hidden: STATE_CONFLICT) and its audit, no text.
create function app.moderate_content(
  p_type text,
  p_id uuid,
  p_action text,
  p_reason text,
  p_notice_reason text,
  p_expected_version integer
)
returns table (action_id uuid, content_version integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
  v_owner uuid;
  v_reason text;
  v_notice public.report_reason;
  v_version integer;
  v_action uuid;
begin
  -- 2.
  if p_id is null or p_expected_version is null
     or p_type is null or p_type not in ('listing', 'wanted', 'review') then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if p_action is null or p_action not in ('hide', 'unhide') then
    perform app.raise_api_error('BAD_REQUEST', 'action', 'invalid_value');
  end if;

  -- 3.
  select c.owner_id into v_owner from app.moderated_content(p_type, p_id) c;
  if v_owner is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if v_owner = v_staff then
    perform app.raise_api_error('SELF_ACTION');
  end if;
  if not app.admin_account_visible(v_staff, v_owner) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if not app.holds_staff_role(v_staff, true) and app.has_open_report_on(v_staff, v_owner) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  v_reason := app.admin_reason(p_reason);
  v_notice := app.notice_reason_of(p_type::public.report_target_type,
    case when p_action = 'unhide' then 'dismiss' else 'hide_content' end::public.report_decision,
    p_notice_reason);

  -- 4.
  if p_type = 'listing' then
    select l.version into v_version from public.listing l where l.id = p_id for update;
  elsif p_type = 'wanted' then
    select w.version into v_version from public.wanted_request w where w.id = p_id for update;
  else
    select r.version into v_version from public.review r where r.id = p_id for update;
  end if;
  if v_version is distinct from p_expected_version or (p_action = 'hide' and exists (
    select 1 from public.report r
     where r.target_type = p_type::public.report_target_type and r.target_id = p_id
       and r.closed_at is null
       and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)
  )) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  perform app.rate_limit_take('RL12:minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_staff::text, 'UTF8')), 60, '1 minute');

  -- 5.
  if p_action = 'hide' then
    v_action := app.hide_content(v_staff, p_type, p_id, v_reason, v_notice, null);
  else
    v_action := app.unhide_content(v_staff, p_type, p_id, v_reason);
  end if;
  perform app.audit(case when p_action = 'hide' then 'content.hidden' else 'content.unhidden' end,
    p_type, p_id, v_action);
  return query
  select v_action, c.version from app.moderated_content(p_type, p_id) c;
end;
$$;
comment on function app.moderate_content(text, uuid, text, text, text, integer) is
  'Task 7.5, API090, API116, API117, BR27, BR36, DEC115 c to h, RL12, TC35, TC51: hides a content or shows it again.';
revoke all on function app.moderate_content(text, uuid, text, text, text, integer) from public;
grant execute on function app.moderate_content(text, uuid, text, text, text, integer) to souq_web;

-- 4b. API118, with API088's order: never oneself, the member the caller may see, a moderator's own
-- open report, the reasons; the account row, then the profile FOR UPDATE at its expected version (the
-- profile's: a name or a picture the member changed meanwhile is a STATE_CONFLICT); RL12. No report
-- is closed (DEC114 w).
create function app.moderate_profile(
  p_id uuid,
  p_action text,
  p_reason text,
  p_notice_reason text,
  p_expected_version integer
)
returns table (action_id uuid, profile_version integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
  v_reason text;
  v_notice public.report_reason;
  v_version integer;
  v_action uuid;
begin
  if p_id is null or p_expected_version is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if p_action is null or p_action not in ('reset_display_name', 'remove_avatar') then
    perform app.raise_api_error('BAD_REQUEST', 'action', 'invalid_value');
  end if;
  if p_id = v_staff then
    perform app.raise_api_error('SELF_ACTION');
  end if;
  if not app.admin_account_visible(v_staff, p_id)
     or not exists (select 1 from public.profile p where p.id = p_id) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if not app.holds_staff_role(v_staff, true) and app.has_open_report_on(v_staff, p_id) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  v_reason := app.admin_reason(p_reason);
  v_notice := app.notice_reason_of('user', 'warn', p_notice_reason);

  perform 1 from public.account_control c where c.user_id = p_id for update;
  select p.version into v_version from public.profile p where p.id = p_id for update;
  if v_version is distinct from p_expected_version then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  perform app.rate_limit_take('RL12:minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_staff::text, 'UTF8')), 60, '1 minute');
  if p_action = 'reset_display_name' then
    v_action := app.reset_display_name(v_staff, p_id, v_reason, v_notice, null);
  else
    v_action := app.remove_avatar(v_staff, p_id, v_reason, v_notice, null);
  end if;
  return query select v_action, p.version from public.profile p where p.id = p_id;
end;
$$;
comment on function app.moderate_profile(uuid, text, text, text, integer) is
  'Task 7.5, API118, DEC115 e, y and k, RL12: resets a member''s name or removes their avatar.';
revoke all on function app.moderate_profile(uuid, text, text, text, integer) from public;
grant execute on function app.moderate_profile(uuid, text, text, text, integer) to souq_web;

-- 5a. API089 and the page's tabs (DEC115 b): one kind of content whose owner the caller may see.
-- p_moderation: hidden (last hidden first), visible or any (newest first; visible: not hidden by
-- moderation). p_status: a listing's status, for API089. The cursor is (the time as text, id).
-- A review only once shown; its comment cut to 120 characters. The owner's name is null for a
-- deleted account.
create function app.admin_contents(
  p_type text,
  p_moderation text,
  p_status public.listing_status,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  content_id uuid,
  title text,
  rating smallint,
  price_minor integer,
  status text,
  hidden_at timestamptz,
  notice_reason text,
  owner_id uuid,
  owner_name text,
  created_at timestamptz,
  version integer,
  sort_key text
)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan'
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_now timestamptz := app.app_now();
  v_hidden boolean := coalesce(p_moderation = 'hidden', false);
  v_after timestamptz;
begin
  if p_type is null or p_type not in ('listing', 'wanted', 'review') then
    perform app.raise_api_error('BAD_REQUEST', 'type', 'invalid_value');
  end if;
  if p_moderation is null or p_moderation not in ('hidden', 'visible', 'any') then
    perform app.raise_api_error('BAD_REQUEST', 'moderation', 'invalid_value');
  end if;
  if p_status is not null and p_type <> 'listing' then
    perform app.raise_api_error('BAD_REQUEST', 'status', 'invalid_value');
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
  select c.id, c.title, c.rating, c.price_minor, c.status, c.hidden_at,
         case when c.hidden_at is not null then
           (select m.notice_reason::text from public.moderation_log m
             where m.id = app.running_hide(p_type, c.id)) end,
         c.owner_id, case when p.deleted_at is null then p.display_name end,
         c.created_at, c.version,
         (case when v_hidden then c.hidden_at else c.created_at end)::text
    from (
      select l.id, l.title, null::smallint as rating, l.price_minor, l.status::text as status,
             l.moderation_hidden_at as hidden_at, l.seller_id as owner_id, l.created_at, l.version
        from public.listing l
       where p_type = 'listing' and (p_status is null or l.status = p_status)
      union all
      select w.id, w.title, null, w.budget_minor,
             app.wanted_status_at(w.status, w.expires_at, v_now)::text,
             w.moderation_hidden_at, w.requester_id, w.created_at, w.version
        from public.wanted_request w
       where p_type = 'wanted'
      union all
      select r.id, pg_catalog.substr(r.comment, 1, 120), r.rating, null, null,
             r.moderation_hidden_at, r.author_id, r.created_at, r.version
        from public.review r
        join public.deal d on d.id = r.deal_id
       where p_type = 'review'
         and (r.moderation_hidden_at is not null
              or app.review_shown(r.deal_id, r.author_id, d.completed_at, v_now))
    ) c
    join public.profile p on p.id = c.owner_id
   where (p_moderation = 'any' or (c.hidden_at is not null) = v_hidden)
     and app.content_owner_visible(v_staff, c.owner_id)
     and (p_after_id is null
          or ((case when v_hidden then c.hidden_at else c.created_at end), c.id) < (v_after, p_after_id))
   order by (case when v_hidden then c.hidden_at else c.created_at end) desc, c.id desc
   limit p_limit;
end;
$$;
comment on function app.admin_contents(text, text, public.listing_status, text, uuid, integer) is
  'Task 7.5, API089, DEC115 b and c: listings, requests or shown reviews whose owner the staff member may see.';
revoke all on function app.admin_contents(text, text, public.listing_status, text, uuid, integer) from public;
grant execute on function app.admin_contents(text, text, public.listing_status, text, uuid, integer) to souq_web;

-- 5b. SEC09, DEC115 m: opening a content's admin page is audited, each time, with no text.
create function app.open_admin_content(p_type text, p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
begin
  if not exists (
    select 1 from app.moderated_content(p_type, p_id) c
     where app.content_owner_visible(v_staff, c.owner_id)
  ) then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  perform app.audit('content.viewed', p_type, p_id);
end;
$$;
comment on function app.open_admin_content(text, uuid) is
  'Task 7.5, SEC09, DEC115 m: audits the opening of a content''s admin page by a staff member who may see it.';
revoke all on function app.open_admin_content(text, uuid) from public;
grant execute on function app.open_admin_content(text, uuid) to souq_web;

-- 5c. One content, or no row for one the staff member may not see. body: the description or the
-- comment. subject_*: the member a review is about. public_page: its public page (a review: its
-- subject's profile) shows it now. pending_deal: DEC115 r, with nothing about the deal.
create function app.admin_content(p_type text, p_id uuid)
returns table (
  content_id uuid,
  owner_id uuid,
  owner_name text,
  owner_deleted boolean,
  title text,
  body text,
  price_minor integer,
  is_negotiable boolean,
  condition text,
  urgent boolean,
  category_label_ar text,
  rating smallint,
  subject_id uuid,
  subject_name text,
  status text,
  created_at timestamptz,
  hidden_at timestamptz,
  notice_reason text,
  version integer,
  public_page boolean,
  image_ids uuid[],
  image_public_ready boolean[],
  is_self boolean,
  reporter_blocked boolean,
  pending_deal boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_now timestamptz := app.app_now();
  v_owner_role boolean := app.holds_staff_role(v_staff, true);
begin
  return query
  select p_id, p.id, case when p.deleted_at is null then p.display_name end,
         p.deleted_at is not null,
         c.title, c.body, c.price_minor, c.is_negotiable, c.condition, c.urgent, g.label_ar,
         c.rating, c.subject_id, case when s.deleted_at is null then s.display_name end,
         c.status, c.created_at, c.hidden_at,
         (select m.notice_reason::text from public.moderation_log m
           where c.hidden_at is not null and m.id = app.running_hide(p_type, p_id)),
         c.version,
         app.report_target_now(p_type::public.report_target_type, p_id) = 'visible',
         img.ids, img.ready,
         p.id = v_staff,
         not v_owner_role and app.has_open_report_on(v_staff, p.id),
         app.has_pending_deal(p_type, p_id)
    from app.moderated_content(p_type, p_id) o
    join public.profile p on p.id = o.owner_id
    cross join lateral (
      select l.title, l.description as body, l.price_minor, l.is_negotiable,
             l.condition::text as condition, null::boolean as urgent, l.category_id,
             null::smallint as rating, null::uuid as subject_id, l.status::text as status,
             l.created_at, l.moderation_hidden_at as hidden_at, l.version
        from public.listing l where p_type = 'listing' and l.id = p_id
      union all
      select w.title, w.description, w.budget_minor, null, null, w.urgent, w.category_id, null, null,
             app.wanted_status_at(w.status, w.expires_at, v_now)::text, w.created_at,
             w.moderation_hidden_at, w.version
        from public.wanted_request w where p_type = 'wanted' and w.id = p_id
      union all
      select null, r.comment, null, null, null, null, null, r.rating, r.subject_id, null,
             r.created_at, r.moderation_hidden_at, r.version
        from public.review r where p_type = 'review' and r.id = p_id
    ) c
    left join public.category g on g.id = c.category_id
    left join public.profile s on s.id = c.subject_id
    cross join lateral (
      select coalesce(pg_catalog.array_agg(i.media_id order by i.position), '{}'::uuid[]) as ids,
             coalesce(pg_catalog.array_agg(
               (select pg_catalog.count(*) from public.media_derivative d
                 where d.media_id = i.media_id and d.visibility = 'public'
                   and d.deleted_at is null and d.variant in ('w150', 'w600', 'w1200')) = 3
               order by i.position), '{}'::boolean[]) as ready
        from public.listing_image i where p_type = 'listing' and i.listing_id = p_id
    ) img
   where app.content_owner_visible(v_staff, o.owner_id);
end;
$$;
comment on function app.admin_content(text, uuid) is
  'Task 7.5, DEC115 a to d and r: one listing, request or shown review for a staff member who may see its owner.';
revoke all on function app.admin_content(text, uuid) from public;
grant execute on function app.admin_content(text, uuid) to souq_web;

-- 5d. DEC115 d: the open cases on the content that the staff member may review, oldest first.
create function app.admin_content_reports(p_type text, p_id uuid)
returns table (report_id uuid, reason text, status text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
begin
  return query
  select r.id, r.reason::text, r.status::text, r.created_at
    from public.report r
   where r.target_type::text = p_type and r.target_id = p_id and r.closed_at is null
     and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)
   order by r.created_at, r.id
   limit 50;
end;
$$;
comment on function app.admin_content_reports(text, uuid) is
  'Task 7.5, DEC115 d: the open cases on a content that the staff member may review.';
revoke all on function app.admin_content_reports(text, uuid) from public;
grant execute on function app.admin_content_reports(text, uuid) to souq_web;

-- 5e. The hidings of the content and their liftings, newest first. TC76 as app.admin_account_history:
-- an action that closed the reader's own report shows neither its reviewer nor the reason.
create function app.admin_content_history(p_type text, p_id uuid)
returns table (
  action_id uuid,
  action text,
  reversed_at timestamptz,
  notice_reason text,
  reason text,
  actor_name text,
  own_report boolean,
  report_id uuid,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
begin
  return query
  select m.id, m.action::text, m.reversed_at, m.notice_reason::text,
         case when not own.mine then m.reason end,
         case when not own.mine and ap.deleted_at is null then ap.display_name end,
         own.mine,
         (select r.id from public.report r
           where r.id = m.report_id
             and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)),
         m.created_at
    from public.moderation_log m
    join public.profile ap on ap.id = m.actor_id
    cross join lateral (
      select m.actor_id <> v_staff and exists (
        select 1 from public.report r
         where r.moderation_action_id = m.id and r.reporter_id = v_staff) as mine
    ) own
   where m.target_type = p_type and m.target_id = p_id
     and app.content_owner_visible(v_staff, m.target_user_id)
   order by m.created_at desc, m.id desc
   limit 50;
end;
$$;
comment on function app.admin_content_history(text, uuid) is
  'Task 7.5, TC76: the hidings of a content and their liftings, newest first.';
revoke all on function app.admin_content_history(text, uuid) from public;
grant execute on function app.admin_content_history(text, uuid) to souq_web;

-- 5f. API041 for a listing's image in the panel (SEC08, SEC09, DEC115 m): a hidden listing has no
-- public copies, so a staff member who may see it opens each image by a short private link, audited
-- each time. No row otherwise (the same NOT_FOUND).
create function app.content_image_access(p_media uuid, p_listing uuid)
returns table (object_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
  v_key text;
begin
  select d.object_key into v_key
    from public.listing_image i
    join public.listing l on l.id = i.listing_id
    join public.media_asset a on a.id = i.media_id
    join public.media_derivative d
      on d.media_id = a.id and d.variant = 'w1200' and d.visibility = 'private'
   where i.listing_id = p_listing and i.media_id = p_media
     and a.status <> 'deleted' and d.deleted_at is null
     and app.content_owner_visible(v_staff, l.seller_id);
  if v_key is null then
    return;
  end if;
  perform app.audit('content.image_viewed', 'listing', p_listing);
  return query select v_key;
end;
$$;
comment on function app.content_image_access(uuid, uuid) is
  'Task 7.5, API041, SEC09, DEC115 m: the private file of a listing''s image for a staff member, audited.';
revoke all on function app.content_image_access(uuid, uuid) from public;
grant execute on function app.content_image_access(uuid, uuid) to souq_web;

-- 5g. DEC115 s: which of the given listings, requests, reviews or members the reader may act on as
-- staff («راجع في الإدارة» instead of «أبلغ»). No row for a member without a role. It needs no admin
-- session: it says only what the panel would show them after the password.
create function app.moderatable_targets(p_type text, p_ids uuid[])
returns table (target_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
  v_owner_role boolean := app.holds_staff_role(v_member, true);
begin
  if not v_owner_role and not app.holds_staff_role(v_member, false) then
    return;
  end if;
  return query
  select x.id
    from pg_catalog.unnest(p_ids) as x(id)
    cross join lateral (
      select p.id as owner_id from public.profile p
       where p_type = 'user' and p.id = x.id and p.deleted_at is null
      union all
      select c.owner_id from app.moderated_content(p_type, x.id) c where p_type <> 'user'
    ) o
   where o.owner_id <> v_member
     and app.admin_account_visible(v_member, o.owner_id)
     and (v_owner_role or not app.has_open_report_on(v_member, o.owner_id));
end;
$$;
comment on function app.moderatable_targets(text, uuid[]) is
  'Task 7.5, DEC115 s: which of the given targets the reader may act on as staff; none without a role.';
revoke all on function app.moderatable_targets(text, uuid[]) from public;
grant execute on function app.moderatable_targets(text, uuid[]) to souq_web;

-- 5h. DEC115 w: the reason the session member was told for each of their own hidden listings or
-- requests (their review's comes with app.deal_reviews_for). Nothing about a report (BR17).
create function app.my_hidden_content(p_type text, p_ids uuid[])
returns table (content_id uuid, notice_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  return query
  select x.id, m.notice_reason::text
    from pg_catalog.unnest(p_ids) as x(id)
    join public.moderation_log m on m.id = app.running_hide(p_type, x.id)
   where p_type in ('listing', 'wanted') and m.target_user_id = v_member;
end;
$$;
comment on function app.my_hidden_content(text, uuid[]) is
  'Task 7.5, DEC115 w, BR17: the reason the session member was told for their own hidden content.';
revoke all on function app.my_hidden_content(text, uuid[]) from public;
grant execute on function app.my_hidden_content(text, uuid[]) to souq_web;

-- 6a. DEC115 t (defect 1): as task 6.2, but a review hidden by moderation keeps its stars and its
-- comment from its subject; its author reads it with the reason they were told.
drop function app.deal_reviews_for(uuid[]);
create function app.deal_reviews_for(p_deals uuid[])
returns table (
  deal_id uuid,
  mine_id uuid,
  mine_rating smallint,
  mine_comment text,
  mine_created_at timestamptz,
  mine_shown boolean,
  mine_hidden boolean,
  mine_hidden_reason text,
  publishes_at timestamptz,
  received boolean,
  received_shown boolean,
  received_hidden boolean,
  received_rating smallint,
  received_comment text,
  received_created_at timestamptz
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
  return query
  select d.id,
         m.id, m.rating, m.comment, m.created_at,
         case when m.id is null then null
              else m.moderation_hidden_at is null
                   and app.review_shown(d.id, m.author_id, d.completed_at, v_now) end,
         m.moderation_hidden_at is not null, m.moderation_reason,
         case when d.completed_at is null then null
              else app.review_publishes_at(d.completed_at) end,
         o.id is not null,
         vis.shown,
         o.moderation_hidden_at is not null,
         case when vis.shown
              then o.rating end,
         case when vis.shown
              then o.comment end,
         case when vis.shown
              then o.created_at end
    from public.deal d
    left join public.review m on m.deal_id = d.id and m.author_id = v_member
    left join public.review o on o.deal_id = d.id and o.author_id <> v_member
    cross join lateral (
      select o.id is not null and o.moderation_hidden_at is null
             and app.review_shown(d.id, o.author_id, d.completed_at, v_now) as shown
    ) vis
   where d.id = any(p_deals)
     and (d.seller_id = v_member or d.buyer_id = v_member);
end;
$$;
comment on function app.deal_reviews_for(uuid[]) is
  'Task 6.2, API067, API068, DEC108 a: the session member''s review of each of their deals and the received one (content once shown).';
revoke all on function app.deal_reviews_for(uuid[]) from public;
grant execute on function app.deal_reviews_for(uuid[]) to souq_web;

-- 6b. DEC115 l: the two profile decisions for a member's case only.
create or replace function app.report_decision_allowed(
  p_type public.report_target_type,
  p_decision public.report_decision
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_decision::text
           when 'hide_content' then p_type::text in ('listing', 'wanted', 'review')
           when 'reset_display_name' then p_type::text = 'user'
           when 'remove_avatar' then p_type::text = 'user'
           else true
         end
$$;
comment on function app.report_decision_allowed(public.report_target_type, public.report_decision) is
  'DEC112 c, DEC115 l: hide_content for listings, requests and reviews; the name and the avatar for members; the rest for every type.';

-- 6c. API086 as task 7.3, with the two decisions, and defect 2 (DEC115 d): hide_content on content
-- hidden already closes the case with the running hiding, no second action and no second notice.
create or replace function app.decide_report(
  p_id uuid,
  p_decision text,
  p_reason text,
  p_notice_reason text,
  p_expected_version integer
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_actor(false);
  v_now timestamptz := app.app_now();
  v_decision public.report_decision;
  v_reason text;
  v_notice public.report_reason;
  v_case record;
  v_ids uuid[];
  v_action uuid;
  v_report uuid;
  v_status public.report_status;
  v_hidden boolean := false;
begin
  -- 2.
  if p_id is null or p_decision is null or p_expected_version is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  if p_decision not in ('dismiss', 'warn', 'hide_content', 'reset_display_name', 'remove_avatar',
                        'suspend_7d', 'suspend_30d', 'ban') then
    perform app.raise_api_error('BAD_REQUEST', 'decision', 'invalid_value');
  end if;
  v_decision := p_decision::public.report_decision;
  v_reason := app.admin_reason(p_reason);

  -- 3.
  select r.reporter_id, r.target_user_id, r.target_type, r.target_id into v_case
    from public.report r where r.id = p_id;
  if not found or not app.report_reviewer_allowed(v_staff, v_case.reporter_id, v_case.target_user_id)
  then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if not app.report_decision_allowed(v_case.target_type, v_decision) then
    perform app.raise_api_error('VALIDATION_FAILED', 'decision', 'not_allowed_for_target');
  end if;
  if v_decision = 'ban' and not app.holds_staff_role(v_staff, true) then
    perform app.raise_api_error('FORBIDDEN');
  end if;
  v_notice := app.notice_reason_of(v_case.target_type, v_decision, p_notice_reason);

  -- 4.
  if v_decision in ('warn', 'reset_display_name', 'remove_avatar', 'suspend_7d', 'suspend_30d', 'ban')
  then
    if v_case.target_user_id is null or exists (
      select 1 from public.profile p where p.id = v_case.target_user_id and p.deleted_at is not null
    ) then
      perform app.raise_api_error('STATE_CONFLICT');
    end if;
    perform 1 from public.account_control c where c.user_id = v_case.target_user_id for update;
  end if;
  -- DEC112 w: a member or a conversation case alone; otherwise every open report on the target
  -- that the caller may review (a report of their own stays open for another reviewer).
  if v_case.target_type in ('user', 'conversation') then
    v_ids := array[p_id];
  else
    select pg_catalog.array_agg(x.id order by x.id) into v_ids
      from (select r.id from public.report r
             where r.target_type = v_case.target_type and r.target_id = v_case.target_id
               and (r.id = p_id
                    or (r.closed_at is null
                        and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)))
             order by r.id
               for update) x;
  end if;
  perform 1 from public.report r where r.id = any (v_ids) order by r.id for update;

  -- 5.
  if not exists (
    select 1 from public.report r
     where r.id = p_id and r.closed_at is null and r.version = p_expected_version
  ) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  perform app.rate_limit_take('RL12:minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_staff::text, 'UTF8')), 60, '1 minute');

  -- 6.
  if v_decision = 'warn' then
    v_action := app.warn_member(v_staff, v_case.target_user_id, v_reason, v_notice, p_id);
  elsif v_decision = 'hide_content' then
    -- DEC115 d: under the content's lock.
    if v_case.target_type = 'listing' then
      select l.moderation_hidden_at is not null into v_hidden
        from public.listing l where l.id = v_case.target_id for update;
    elsif v_case.target_type = 'wanted' then
      select w.moderation_hidden_at is not null into v_hidden
        from public.wanted_request w where w.id = v_case.target_id for update;
    else
      select r.moderation_hidden_at is not null into v_hidden
        from public.review r where r.id = v_case.target_id for update;
    end if;
    if v_hidden then
      v_action := app.running_hide(v_case.target_type::text, v_case.target_id);
      -- What its owner was told is the running hiding's reason, not a new one.
      select m.notice_reason into v_notice from public.moderation_log m where m.id = v_action;
    else
      v_action := app.hide_content(v_staff, v_case.target_type::text, v_case.target_id, v_reason,
        v_notice, p_id);
    end if;
  elsif v_decision = 'reset_display_name' then
    v_action := app.reset_display_name(v_staff, v_case.target_user_id, v_reason, v_notice, p_id);
  elsif v_decision = 'remove_avatar' then
    v_action := app.remove_avatar(v_staff, v_case.target_user_id, v_reason, v_notice, p_id);
  elsif v_decision in ('suspend_7d', 'suspend_30d') then
    v_action := app.restrict_account(v_staff, v_case.target_user_id, 'suspend',
      case when v_decision = 'suspend_7d' then 7 else 30 end, v_reason, v_notice, p_id);
  elsif v_decision = 'ban' then
    v_action := app.restrict_account(v_staff, v_case.target_user_id, 'ban', null, v_reason,
      v_notice, p_id);
  end if;

  v_status := case when v_decision = 'dismiss' then 'dismissed' else 'actioned' end::public.report_status;
  foreach v_report in array v_ids loop
    update public.report r
       set status = v_status, closed_at = v_now, decision = v_decision,
           decision_reason = v_reason, notice_reason = v_notice, decided_by = v_staff,
           moderation_action_id = v_action, version = r.version + 1, updated_at = v_now
     where r.id = v_report and r.closed_at is null;
    if found then
      perform app.audit('report.decided', 'report', v_report, v_action,
        pg_catalog.jsonb_build_object('decision', v_decision));
      perform app.notify(
        (select r.reporter_id from public.report r where r.id = v_report),
        'report.closed', 'report', v_report, 'report.closed:' || v_report::text);
    end if;
  end loop;
  return v_action;
end;
$$;

-- 7a. API084 as task 7.3, with what the decision form needs: a pending deal on the content
-- (DEC115 r), and whether the member has an avatar and a name the site gave.
drop function app.admin_report(uuid);
create function app.admin_report(p_id uuid)
returns table (
  report_id uuid,
  target_type text,
  target_id uuid,
  target_user_id uuid,
  target_user_name text,
  target_user_staff boolean,
  target_user_owner boolean,
  target_label text,
  target_now text,
  reason text,
  details text,
  status text,
  assigned_to uuid,
  assigned_name text,
  reporter_id uuid,
  reporter_name text,
  created_at timestamptz,
  closed_at timestamptz,
  version integer,
  decision text,
  decision_reason text,
  notice_reason text,
  decided_by uuid,
  decided_by_name text,
  account_state text,
  suspended_until timestamptz,
  deletion_requested boolean,
  pending_deal boolean,
  has_avatar boolean,
  name_system boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_now timestamptz := app.app_now();
begin
  return query
  select r.id, r.target_type::text, r.target_id, r.target_user_id,
         case when tp.deleted_at is null then tp.display_name end,
         app.holds_staff_role(r.target_user_id, false),
         app.holds_staff_role(r.target_user_id, true),
         r.target_label,
         app.report_target_now(r.target_type, r.target_id),
         r.reason::text, r.details, r.status::text, r.assigned_to, ap.display_name,
         r.reporter_id,
         case when rp.deleted_at is null then rp.display_name end,
         r.created_at, r.closed_at, r.version, r.decision::text, r.decision_reason,
         r.notice_reason::text, r.decided_by, dp.display_name,
         app.account_state_at(c.status, c.suspended_until, v_now),
         case when app.account_state_at(c.status, c.suspended_until, v_now) = 'suspended'
              then c.suspended_until end,
         c.deletion_requested_at is not null,
         app.has_pending_deal(r.target_type::text, r.target_id),
         tp.avatar_id is not null,
         coalesce(app.display_name_system(tp.display_name), false)
    from public.report r
    join public.profile rp on rp.id = r.reporter_id
    left join public.profile tp on tp.id = r.target_user_id
    left join public.account_control c on c.user_id = r.target_user_id
    left join public.profile ap on ap.id = r.assigned_to
    left join public.profile dp on dp.id = r.decided_by
   where r.id = p_id
     and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id);
end;
$$;
comment on function app.admin_report(uuid) is
  'Task 7.3, API084, DEC112 d, k and w: one case for a staff member who may review it, else no row.';
revoke all on function app.admin_report(uuid) from public;
grant execute on function app.admin_report(uuid) to souq_web;

-- 7b. The member's page as task 7.4, with the profile's version for API118.
drop function app.admin_account(uuid);
create function app.admin_account(p_id uuid)
returns table (
  user_id uuid,
  display_name text,
  avatar_media_id uuid,
  email text,
  account_state text,
  suspended_until timestamptz,
  deletion_requested_at timestamptz,
  roles public.app_role[],
  joined_at timestamptz,
  version integer,
  public_page boolean,
  active_listings integer,
  active_wanted integer,
  is_self boolean,
  reporter_blocked boolean,
  profile_version integer,
  has_avatar boolean,
  name_system boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_owner boolean := app.holds_staff_role(v_staff, true);
  v_now timestamptz := app.app_now();
begin
  return query
  select p.id, p.display_name, app.public_avatar(p.id),
         case when v_owner then
           (select u.email::text from auth.users u where u.id = p.auth_user_id) end,
         app.account_state_at(c.status, c.suspended_until, v_now),
         case when app.account_state_at(c.status, c.suspended_until, v_now) = 'suspended'
              then c.suspended_until end,
         c.deletion_requested_at,
         coalesce((select pg_catalog.array_agg(g.role order by g.role) from public.role_grant g
                    where g.user_id = p.id and g.revoked_at is null), '{}'::public.app_role[]),
         p.joined_at, c.version, not p.hidden_from_public,
         (select pg_catalog.count(*)::integer from public.listing l
           where l.seller_id = p.id and l.status = 'active'),
         (select pg_catalog.count(*)::integer from public.wanted_request w
           where w.requester_id = p.id and w.status = 'active' and w.expires_at > v_now),
         p.id = v_staff,
         not v_owner and app.has_open_report_on(v_staff, p.id),
         p.version, p.avatar_id is not null, app.display_name_system(p.display_name)
    from public.profile p
    join public.account_control c on c.user_id = p.id
   where p.id = p_id
     and p.deleted_at is null
     and app.admin_account_visible(v_staff, p.id);
end;
$$;
comment on function app.admin_account(uuid) is
  'Task 7.4, DEC114 a, c, d and w: one member for a staff member who may see them, the email for the owner role only.';
revoke all on function app.admin_account(uuid) from public;
grant execute on function app.admin_account(uuid) to souq_web;

-- 7c. DEC114 s with the content's id for its link, and the removed name (staff only).
drop function app.admin_account_history(uuid, integer);
create function app.admin_account_history(p_id uuid, p_limit integer)
returns table (
  action_id uuid,
  action text,
  target_type text,
  target_id uuid,
  suspend_days integer,
  ends_at timestamptz,
  reversed_at timestamptz,
  notice_reason text,
  reason text,
  actor_name text,
  own_report boolean,
  report_id uuid,
  created_at timestamptz,
  previous_name text,
  total integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff uuid := app.staff_read_actor(false);
begin
  if p_limit is not null and p_limit < 1 then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  return query
  select m.id, m.action::text, m.target_type, m.target_id, m.suspend_days::integer, m.ends_at, m.reversed_at,
         m.notice_reason::text,
         case when not own.mine then m.reason end,
         case when not own.mine and ap.deleted_at is null then ap.display_name end,
         own.mine,
         (select r.id from public.report r
           where r.id = m.report_id
             and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)),
         m.created_at,
         case when not own.mine then m.previous_name end,
         (pg_catalog.count(*) over ())::integer
    from public.moderation_log m
    join public.profile ap on ap.id = m.actor_id
    cross join lateral (
      -- A hiding by the reader themselves may also have closed their own report (DEC115 d).
      select m.actor_id <> v_staff and exists (
        select 1 from public.report r
         where r.moderation_action_id = m.id and r.reporter_id = v_staff) as mine
    ) own
   where m.target_user_id = p_id
     and app.admin_account_visible(v_staff, p_id)
   order by m.created_at desc, m.id desc
   limit p_limit;
end;
$$;
comment on function app.admin_account_history(uuid, integer) is
  'Task 7.4, DEC114 s, TC76: the moderation actions on a member and their content, newest first.';
revoke all on function app.admin_account_history(uuid, integer) from public;
grant execute on function app.admin_account_history(uuid, integer) to souq_web;

-- 7d. API078 as task 7.3, with where a content notice opens: the tab of the listing or the request
-- now, or the deal of the review.
drop function app.my_notifications(timestamptz, uuid, integer);
create function app.my_notifications(p_before_created timestamptz, p_before_id uuid, p_limit integer)
returns table (
  id uuid, event_type text, context_type public.notification_context_type, context_id uuid,
  read_at timestamptz, created_at timestamptz, report_outcome text, notice_reason text,
  notice_target text, restriction_ends_at timestamptz, notice_tab text, notice_deal_id uuid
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
  select n.id, n.event_type, n.context_type, n.context_id, n.read_at, n.created_at,
         app.reporter_outcome(r.status), m.notice_reason::text, m.target_type, m.ends_at,
         case m.target_type
           when 'listing' then
             (select l.status::text from public.listing l where l.id = m.target_id)
           when 'wanted' then
             (select app.wanted_status_at(w.status, w.expires_at, app.app_now())::text
                from public.wanted_request w where w.id = m.target_id)
         end,
         case when m.target_type = 'review' then
           (select v.deal_id from public.review v where v.id = m.target_id) end
    from public.notification n
    left join public.report r
      on n.event_type = 'report.closed' and n.context_type = 'report'
     and r.id = n.context_id and r.reporter_id = n.recipient_id
    left join public.moderation_log m
      on n.event_type like 'moderation.%' and n.context_type = 'account'
     and m.id = n.context_id and m.target_user_id = n.recipient_id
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
  'Task 3.8, API078, FR48, RET07, task 7.3: the session member''s notifications of the last 90 days.';
revoke all on function app.my_notifications(timestamptz, uuid, integer) from public;
grant execute on function app.my_notifications(timestamptz, uuid, integer) to souq_web;
