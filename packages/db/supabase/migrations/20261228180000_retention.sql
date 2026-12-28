-- Task 8.1 (plan/task-8.1.md, DEC119): the final deletion of an account 30 days after its request
-- and the retention periods. FR72, FR73, NFR15, RET01 to RET08, RET11, RET12, DEC41, DEC47, DEC61,
-- DEC71, DEC81, DEC91, DEC108, DEC118, TC59, TC83.
--  1. content_erased_at marks a listing or a request whose text and images are gone while a
--     conversation or a deal still refers to its row. conversation.archived_at marks an emptied
--     conversation that a deal still needs (DEC119 d).
--  2. One predicate per type (app.due_*), used by the count, the selection and the second check
--     under the row lock, so nothing is counted one way and deleted another.
--  3. app.retention_purge(type, cap, delete) for souq_worker counts, or deletes at most `cap` rows.
--     With more due than the cap, a type with a stop deletes nothing and answers over_limit.
--  4. app.accounts_due() and app.purge_account(user): one transaction for each account.
--  5. The reads and writes that must not show or use an emptied conversation or an erased content.
--  6. API026 refuses an account with a live management role (DEC119 h).
-- Nothing here deletes by itself: the worker calls it, and RETENTION_MODE=count only counts.

alter table public.listing add column content_erased_at timestamptz;
alter table public.wanted_request add column content_erased_at timestamptz;
alter table public.listing
  add constraint listing_erased_archived check (content_erased_at is null or status = 'archived');
alter table public.wanted_request
  add constraint wanted_erased_closed check (content_erased_at is null or status <> 'active');
comment on column public.listing.content_erased_at is
  'DEC119: the text and images are erased; the row stays for a conversation or a deal.';
comment on column public.wanted_request.content_erased_at is
  'DEC119: the text is erased; the row stays for a conversation or a deal.';
comment on column public.conversation.archived_at is
  'DEC119 d: emptied after its period. Nobody reads it; it stays for its deal and is reused if the two write again.';

create index conversation_retention on public.conversation (last_activity_at)
  where archived_at is null;
create index notification_retention on public.notification (created_at);

-- ---------------------------------------------------------------------------------------------
-- 2. What is due. p_id: that row only (the check under its lock). Internal, no grant.
-- ---------------------------------------------------------------------------------------------

-- DEC119 a and edit 2: 365 days after the last message, or after the creation without one.
create function app.due_conversations(p_now timestamptz, p_id uuid default null)
returns setof uuid language sql stable set search_path = '' as $$
  select c.id from public.conversation c
   where c.archived_at is null
     and c.last_activity_at <= p_now - interval '365 days'
     and (p_id is null or c.id = p_id)
$$;

-- Sold 180 days ago: archived by the site (sold_auto), and its public images removed.
create function app.due_sold(p_now timestamptz, p_id uuid default null)
returns setof uuid language sql stable set search_path = '' as $$
  select l.id from public.listing l
   where l.status = 'sold'
     and l.sold_at <= p_now - interval '180 days'
     and (p_id is null or l.id = p_id)
$$;

-- Archived 365 days ago, or erased already and no longer needed by a conversation or a deal.
create function app.due_listings(p_now timestamptz, p_id uuid default null)
returns setof uuid language sql stable set search_path = '' as $$
  select l.id from public.listing l
   where l.status = 'archived'
     and (p_id is null or l.id = p_id)
     and case when l.content_erased_at is null
              then l.archived_at <= p_now - interval '365 days'
              else not exists (select 1 from public.conversation c where c.listing_id = l.id)
                   and not exists (select 1 from public.deal d where d.listing_id = l.id) end
$$;

create function app.due_wanted(p_now timestamptz, p_id uuid default null)
returns setof uuid language sql stable set search_path = '' as $$
  select w.id from public.wanted_request w
   where w.status <> 'active'
     and (p_id is null or w.id = p_id)
     and case when w.content_erased_at is null
              then w.closed_at <= p_now - interval '365 days'
              else not exists (select 1 from public.conversation c where c.wanted_id = w.id)
                   and not exists (select 1 from public.deal d where d.wanted_id = w.id) end
$$;

-- Completed or cancelled 730 days ago (a pending one past its seven days is cancelled first by
-- deal.expire). Its reviews go with it (RET11).
create function app.due_deals(p_now timestamptz, p_id uuid default null)
returns setof uuid language sql stable set search_path = '' as $$
  select d.id from public.deal d
   where d.status <> 'pending'
     and coalesce(d.completed_at, d.cancelled_at) <= p_now - interval '730 days'
     and (p_id is null or d.id = p_id)
$$;

-- Closed 365 days ago (RET05). An open report is never due.
create function app.due_reports(p_now timestamptz, p_id uuid default null)
returns setof uuid language sql stable set search_path = '' as $$
  select r.id from public.report r
   where r.closed_at <= p_now - interval '365 days'
     and (p_id is null or r.id = p_id)
$$;

-- DEC41: 30 days after the request, whatever the account's status (DEC119 f and g).
create function app.due_accounts(p_now timestamptz, p_id uuid default null)
returns setof uuid language sql stable set search_path = '' as $$
  select c.user_id
    from public.account_control c
    join public.profile p on p.id = c.user_id
   where c.deletion_requested_at is not null
     and app.deletion_deadline(c.deletion_requested_at) <= p_now
     and p.deleted_at is null
     and (p_id is null or c.user_id = p_id)
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. The deletions of one row. Internal, no grant; the caller holds the row's lock.
-- ---------------------------------------------------------------------------------------------

-- The images leave at once: media.publish removes the public copies, media.cleanup the files.
-- An image that is evidence of a report stays for the report's life (app.media_held_by_report).
create function app.erase_listing(p_id uuid, p_now timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  v_media uuid[];
  v_version integer;
begin
  select l.version + 1 into v_version from public.listing l where l.id = p_id;
  select coalesce(pg_catalog.array_agg(i.media_id order by i.position), '{}'::uuid[]) into v_media
    from public.listing_image i where i.listing_id = p_id;
  if pg_catalog.cardinality(v_media) > 0 then
    delete from public.listing_image i where i.listing_id = p_id;
    update public.media_asset a
       set detached_at = p_now, expires_at = p_now, version = a.version + 1, updated_at = p_now
     where a.id = any (v_media) and a.status <> 'deleted';
    perform app.enqueue_job('media.publish',
      pg_catalog.jsonb_build_object('listing_id', p_id,
        'detached_media_ids', pg_catalog.to_jsonb(v_media)),
      'media.publish:' || p_id::text || ':' || v_version::text);
  end if;
  delete from public.favorite f where f.listing_id = p_id;
  if exists (select 1 from public.conversation c where c.listing_id = p_id)
     or exists (select 1 from public.deal d where d.listing_id = p_id) then
    update public.listing l
       set title = 'إعلان محذوف', description = 'حذف محتوى هذا الإعلان', price_minor = 0,
           is_negotiable = false, content_erased_at = coalesce(l.content_erased_at, p_now),
           version = v_version, updated_at = p_now
     where l.id = p_id;
  else
    delete from public.listing l where l.id = p_id;
  end if;
end;
$$;

create function app.erase_wanted(p_id uuid, p_now timestamptz)
returns void language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.conversation c where c.wanted_id = p_id)
     or exists (select 1 from public.deal d where d.wanted_id = p_id) then
    update public.wanted_request w
       set title = 'طلب محذوف', description = 'حذف محتوى هذا الطلب', budget_minor = null, urgent = false,
           content_erased_at = coalesce(w.content_erased_at, p_now),
           version = w.version + 1, updated_at = p_now
     where w.id = p_id;
  else
    delete from public.wanted_request w where w.id = p_id;
  end if;
end;
$$;

-- An emptied conversation without a message, an offer or a deal is no longer needed.
create function app.drop_empty_conversation(p_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.conversation c
              where c.id = p_id and c.archived_at is not null)
     and not exists (select 1 from public.message m where m.conversation_id = p_id)
     and not exists (select 1 from public.deal d where d.conversation_id = p_id) then
    delete from public.conversation_member m where m.conversation_id = p_id;
    delete from public.conversation c where c.id = p_id;
  end if;
end;
$$;

-- RET04, DEC119 d: the messages, images and offers. The deals keep their own message (it has no
-- text) and the emptied row.
create function app.purge_conversation(p_id uuid, p_now timestamptz)
returns void language plpgsql set search_path = '' as $$
begin
  delete from public.offer o where o.conversation_id = p_id;
  delete from public.message_attachment t
   using public.message m
   where m.id = t.message_id and m.conversation_id = p_id;
  update public.media_asset a
     set detached_at = coalesce(a.detached_at, p_now), expires_at = p_now,
         version = a.version + 1, updated_at = p_now
   where a.purpose = 'chat' and a.context_id = p_id and a.status <> 'deleted';
  delete from public.message m
   where m.conversation_id = p_id
     and not exists (select 1 from public.deal d where d.message_id = m.id);
  update public.conversation c
     set archived_at = p_now, version = c.version + 1
   where c.id = p_id;
  perform app.drop_empty_conversation(p_id);
end;
$$;

create function app.purge_deal(p_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_message uuid;
  v_conversation uuid;
begin
  select d.message_id, d.conversation_id into v_message, v_conversation
    from public.deal d where d.id = p_id;
  perform pg_catalog.set_config('app.retention_purge', 'on', true);
  delete from public.review r where r.deal_id = p_id;
  perform pg_catalog.set_config('app.retention_purge', 'off', true);
  delete from public.deal d where d.id = p_id;
  delete from public.message m where m.id = v_message;
  perform app.drop_empty_conversation(v_conversation);
end;
$$;

create function app.purge_report(p_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  update public.moderation_log m set report_id = null where m.report_id = p_id;
  delete from public.report_evidence e where e.report_id = p_id;
  delete from public.report r where r.id = p_id;
end;
$$;

-- RET11, DEC108 h: a review leaves only with its deal, 730 days after the deal's end, and only
-- through app.purge_deal().
create or replace function app.review_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if pg_catalog.current_setting('app.retention_purge', true) = 'on'
       and exists (select 1 from app.due_deals(app.app_now(), old.deal_id)) then
      return old;
    end if;
    raise exception using
      errcode = '23514',
      message = 'a review is never deleted here',
      constraint = 'review_immutable';
  end if;
  if (new.id, new.deal_id, new.author_id, new.subject_id, new.subject_role, new.rating,
      new.comment, new.created_at)
     is distinct from
     (old.id, old.deal_id, old.author_id, old.subject_id, old.subject_role, old.rating,
      old.comment, old.created_at)
     or new.version <> old.version + 1 then
    raise exception using
      errcode = '23514',
      message = 'a review never changes',
      constraint = 'review_immutable';
  end if;
  return new;
end;
$$;

-- Evidence never changes, except the name of an account that is finally deleted: the site's name
-- for it takes its place (app.purge_account() only), and nothing else of the row.
create or replace function app.report_evidence_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if pg_catalog.current_setting('app.account_purge', true) = 'on'
     and (new.id, new.report_id, new.position, new.captured_at, new.message_seq, new.is_reported,
          new.media_ids, new.content - 'display_name')
         is not distinct from
         (old.id, old.report_id, old.position, old.captured_at, old.message_seq, old.is_reported,
          old.media_ids, old.content - 'display_name')
     and new.content ->> 'display_name' = 'عضو سابق' then
    return new;
  end if;
  raise exception using errcode = 'P0001', message = 'report evidence never changes';
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. The worker's entry points.
-- ---------------------------------------------------------------------------------------------

-- retention.purge (daily) and pnpm retention:check. p_delete false: the count only.
-- Types with a stop (more due than p_cap: nothing is deleted, over_limit true): conversations,
-- sold, contents, deals, reports. The others delete one batch of p_cap rows per call.
create function app.retention_purge(p_type text, p_cap integer, p_delete boolean)
returns table (due integer, deleted integer, skipped integer, over_limit boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := app.app_now();
  v_ids uuid[];
  v_kinds text[];
  v_kind text;
  v_id uuid;
  v_version integer;
  v_due integer := 0;
  v_deleted integer := 0;
  v_skipped integer := 0;
begin
  if p_type is null or p_delete is null or p_cap is null or p_cap < 1 or p_cap > 10000 then
    raise exception using errcode = '22023', message = 'retention_purge: invalid arguments';
  end if;

  if p_type in ('conversations', 'sold', 'contents', 'deals', 'reports') then
    select coalesce(pg_catalog.array_agg(x.id order by x.kind, x.id), '{}'::uuid[]),
           coalesce(pg_catalog.array_agg(x.kind order by x.kind, x.id), '{}'::text[])
      into v_ids, v_kinds
      from (
        select i as id, 'conversation' as kind from app.due_conversations(v_now) i
         where p_type = 'conversations'
        union all
        select i, 'sold' from app.due_sold(v_now) i where p_type = 'sold'
        union all
        select i, 'listing' from app.due_listings(v_now) i where p_type = 'contents'
        union all
        select i, 'wanted' from app.due_wanted(v_now) i where p_type = 'contents'
        union all
        select i, 'deal' from app.due_deals(v_now) i where p_type = 'deals'
        union all
        select i, 'report' from app.due_reports(v_now) i where p_type = 'reports'
      ) x;
    v_due := pg_catalog.cardinality(v_ids);
    if v_due > p_cap or not p_delete then
      return query select v_due, 0, 0, v_due > p_cap;
      return;
    end if;

    -- Each row under its own lock, and its date checked again there.
    for v_index in 1 .. v_due loop
      v_id := v_ids[v_index];
      v_kind := v_kinds[v_index];
      if v_kind = 'conversation' then
        perform 1 from public.conversation c where c.id = v_id for update skip locked;
        if found and exists (select 1 from app.due_conversations(v_now, v_id)) then
          perform app.purge_conversation(v_id, v_now);
          v_deleted := v_deleted + 1;
        else
          v_skipped := v_skipped + 1;
        end if;
      elsif v_kind = 'sold' then
        perform 1 from public.listing l where l.id = v_id for update skip locked;
        if found and exists (select 1 from app.due_sold(v_now, v_id)) then
          update public.listing l
             set status = 'archived', previous_status = 'sold', archive_reason = 'sold_auto',
                 archived_at = v_now, version = l.version + 1, updated_at = v_now
           where l.id = v_id
          returning l.version into v_version;
          perform app.enqueue_job('media.publish',
            pg_catalog.jsonb_build_object('listing_id', v_id),
            'media.publish:' || v_id::text || ':' || v_version::text);
          v_deleted := v_deleted + 1;
        else
          v_skipped := v_skipped + 1;
        end if;
      elsif v_kind = 'listing' then
        perform 1 from public.listing l where l.id = v_id for update skip locked;
        if found and exists (select 1 from app.due_listings(v_now, v_id)) then
          perform app.erase_listing(v_id, v_now);
          v_deleted := v_deleted + 1;
        else
          v_skipped := v_skipped + 1;
        end if;
      elsif v_kind = 'wanted' then
        perform 1 from public.wanted_request w where w.id = v_id for update skip locked;
        if found and exists (select 1 from app.due_wanted(v_now, v_id)) then
          perform app.erase_wanted(v_id, v_now);
          v_deleted := v_deleted + 1;
        else
          v_skipped := v_skipped + 1;
        end if;
      elsif v_kind = 'deal' then
        -- Chapter 07: the conversation, then its deal.
        perform 1 from public.conversation c
          where c.id = (select d.conversation_id from public.deal d where d.id = v_id)
            for update skip locked;
        if found then
          perform 1 from public.deal d where d.id = v_id for update skip locked;
        end if;
        if found and exists (select 1 from app.due_deals(v_now, v_id)) then
          perform app.purge_deal(v_id);
          v_deleted := v_deleted + 1;
        else
          v_skipped := v_skipped + 1;
        end if;
      else
        perform 1 from public.report r where r.id = v_id for update skip locked;
        if found and exists (select 1 from app.due_reports(v_now, v_id)) then
          perform app.purge_report(v_id);
          v_deleted := v_deleted + 1;
        else
          v_skipped := v_skipped + 1;
        end if;
      end if;
    end loop;
    return query select v_due, v_deleted, v_skipped, false;
    return;
  end if;

  -- The types deleted in batches: the rows picked are the rows counted.
  if p_type = 'notifications' then
    -- 90 days (RET06).
    select pg_catalog.count(*)::integer into v_due from public.notification x
     where x.created_at <= v_now - interval '90 days';
    if p_delete then
      delete from public.notification t where t.id in (
        select x.id from public.notification x
         where x.created_at <= v_now - interval '90 days'
         limit p_cap for update skip locked);
      get diagnostics v_deleted = row_count;
    end if;
  elsif p_type = 'moderation_log' then
    -- 730 days; a report that names the decision goes first. A ban stays in force without its record.
    select pg_catalog.count(*)::integer into v_due from public.moderation_log x
     where x.created_at <= v_now - interval '730 days'
         and not exists (select 1 from public.report r where r.moderation_action_id = x.id);
    if p_delete then
      delete from public.moderation_log t where t.id in (
        select x.id from public.moderation_log x
         where x.created_at <= v_now - interval '730 days'
         and not exists (select 1 from public.report r where r.moderation_action_id = x.id)
         limit p_cap for update skip locked);
      get diagnostics v_deleted = row_count;
    end if;
  elsif p_type = 'rate_limits' then
    -- RET12: expires_at is a day after the counter's window.
    select pg_catalog.count(*)::integer into v_due from app.rate_limit_bucket x
     where x.expires_at <= v_now;
    if p_delete then
      delete from app.rate_limit_bucket t where t.ctid in (
        select x.ctid from app.rate_limit_bucket x
         where x.expires_at <= v_now
         limit p_cap for update skip locked);
      get diagnostics v_deleted = row_count;
    end if;
  elsif p_type = 'idempotency' then
    -- 24 hours.
    select pg_catalog.count(*)::integer into v_due from app.idempotency_record x
     where x.expires_at <= v_now;
    if p_delete then
      delete from app.idempotency_record t where t.ctid in (
        select x.ctid from app.idempotency_record x
         where x.expires_at <= v_now
         limit p_cap for update skip locked);
      get diagnostics v_deleted = row_count;
    end if;
  elsif p_type = 'jobs' then
    -- RET08: done 30 days, dead 90.
    select pg_catalog.count(*)::integer into v_due from app.job x
     where ((x.status = 'done' and x.completed_at <= v_now - interval '30 days')
          or (x.status = 'dead' and x.completed_at <= v_now - interval '90 days'));
    if p_delete then
      delete from app.job t where t.id in (
        select x.id from app.job x
         where ((x.status = 'done' and x.completed_at <= v_now - interval '30 days')
          or (x.status = 'dead' and x.completed_at <= v_now - interval '90 days'))
         limit p_cap for update skip locked);
      get diagnostics v_deleted = row_count;
    end if;
  elsif p_type = 'admin_sessions' then
    -- A day after the end (8 hours at most, DEC109 c).
    select pg_catalog.count(*)::integer into v_due from app.admin_session x
     where coalesce(x.ended_at, x.started_at + interval '8 hours') <= v_now - interval '1 day';
    if p_delete then
      delete from app.admin_session t where t.ctid in (
        select x.ctid from app.admin_session x
         where coalesce(x.ended_at, x.started_at + interval '8 hours') <= v_now - interval '1 day'
         limit p_cap for update skip locked);
      get diagnostics v_deleted = row_count;
    end if;
  elsif p_type = 'auth_log' then
    -- Supabase Auth's own log: addresses and network addresses.
    select pg_catalog.count(*)::integer into v_due from auth.audit_log_entries x
     where x.created_at <= v_now - interval '30 days';
    if p_delete then
      delete from auth.audit_log_entries t where t.id in (
        select x.id from auth.audit_log_entries x
         where x.created_at <= v_now - interval '30 days'
         limit p_cap for update skip locked);
      get diagnostics v_deleted = row_count;
    end if;
  else
    raise exception using errcode = '22023', message = 'retention_purge: unknown type';
  end if;
  return query select v_due, v_deleted, 0, false;
end;
$$;

-- account.purge (hourly): who is due, and who has a live management role and is passed over
-- (DEC119 h, the second protection: API026 refuses the request already).
create function app.accounts_due()
returns table (user_id uuid, staff boolean)
language sql stable security definer set search_path = '' as $$
  select i, app.holds_staff_role(i, false) from app.due_accounts(app.app_now()) i order by i
$$;

-- DEC41, DEC119 b, e, f and g: the account's final deletion in one transaction. The profile row
-- stays with its internal id and the site's name «عضو سابق»: the other party's messages, the deals
-- and the reviews refer to it. False: not due any more (recovered, or deleted by another run) or a
-- management role.
create function app.purge_account(p_user uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := app.app_now();
  v_email text;
  v_avatar uuid;
  v_version integer;
  v_id uuid;
begin
  -- The lock API026, API028 and the granting of a role take too.
  perform 1 from public.account_control c where c.user_id = p_user for update;
  if not found
     or not exists (select 1 from app.due_accounts(v_now, p_user))
     or app.holds_staff_role(p_user, false) then
    return false;
  end if;
  -- DEC39: cancelled at the request already; this finds nothing unless a row was missed.
  perform app.cancel_pending_for_account(p_user, 'account_restricted');

  -- DEC119 b: the listings and requests, archived and closed, and erased at once.
  update public.listing l
     set previous_status = l.status, status = 'archived', archive_reason = 'account_deletion',
         archived_at = v_now, version = l.version + 1, updated_at = v_now
   where l.seller_id = p_user and l.status <> 'archived';
  for v_id in
    select l.id from public.listing l
     where l.seller_id = p_user and l.content_erased_at is null order by l.id for update
  loop
    perform app.erase_listing(v_id, v_now);
  end loop;
  update public.wanted_request w
     set status = 'closed', closed_reason = 'account_deletion', closed_at = v_now,
         first_closed_at = coalesce(w.first_closed_at, v_now), version = w.version + 1,
         updated_at = v_now
   where w.requester_id = p_user and w.status = 'active';
  for v_id in
    select w.id from public.wanted_request w
     where w.requester_id = p_user and w.content_erased_at is null order by w.id for update
  loop
    perform app.erase_wanted(v_id, v_now);
  end loop;

  -- The profile: the internal row only.
  select p.avatar_id into v_avatar from public.profile p where p.id = p_user for update;
  update public.profile p
     set display_name = 'عضو سابق', college_id = null, avatar_id = null, deleted_at = v_now,
         version = p.version + 1, updated_at = v_now
   where p.id = p_user
  returning p.version into v_version;
  if v_avatar is not null then
    perform app.enqueue_job('avatar.publish',
      pg_catalog.jsonb_build_object('profile_id', p_user, 'detached_media_id', v_avatar),
      'avatar.publish:' || p_user::text || ':' || v_version::text);
  end if;
  -- Every image but those of a sent message (they stay with the other party's conversation).
  update public.media_asset a
     set detached_at = coalesce(a.detached_at, v_now), expires_at = v_now,
         version = a.version + 1, updated_at = v_now
   where a.owner_id = p_user and a.status <> 'deleted'
     and not exists (select 1 from public.message_attachment t where t.media_id = a.id);

  delete from public.favorite f where f.user_id = p_user;
  delete from public.block b where b.blocker_id = p_user or b.blocked_id = p_user;
  delete from public.notification n where n.recipient_id = p_user;
  delete from public.notification_preference n where n.user_id = p_user;
  delete from public.policy_acknowledgment a where a.user_id = p_user;
  delete from public.member_whatsapp w where w.user_id = p_user;
  delete from app.email_change_confirmation e where e.user_id = p_user;
  delete from app.admin_session s where s.user_id = p_user;
  delete from app.idempotency_record r where r.actor_key = p_user::text;

  -- The name kept beside a decision or a report. The members' own texts stay as they were written.
  update public.moderation_log m
     set previous_name = null
   where m.target_user_id = p_user and m.previous_name is not null;
  update public.report r
     set target_label = 'عضو سابق'
   where r.target_user_id = p_user and r.target_label is not null
     and r.target_type in ('conversation', 'message', 'review', 'user');
  perform pg_catalog.set_config('app.account_purge', 'on', true);
  update public.report_evidence e
     set content = pg_catalog.jsonb_set(e.content, '{display_name}', '"عضو سابق"'::jsonb)
    from public.report r
   where r.id = e.report_id and r.target_type = 'user' and r.target_id = p_user
     and e.content ? 'display_name';
  perform pg_catalog.set_config('app.account_purge', 'off', true);

  -- Supabase Auth: its log holds the address and is not removed with the account. The user row
  -- takes the identities, sessions and tokens with it (their own foreign keys).
  select pg_catalog.lower(u.email::text) into v_email from auth.users u where u.id = p_user;
  delete from auth.audit_log_entries a
   where pg_catalog.strpos(a.payload::text, p_user::text) > 0
      or (v_email <> ''
          and pg_catalog.strpos(pg_catalog.lower(a.payload::text), '"' || v_email || '"') > 0);
  delete from auth.flow_state f where f.user_id = p_user;
  delete from auth.users u where u.id = p_user;

  perform app.audit('account.purged', 'profile', p_user);
  return true;
end;
$$;

revoke all on function app.due_conversations(timestamptz, uuid) from public;
revoke all on function app.due_sold(timestamptz, uuid) from public;
revoke all on function app.due_listings(timestamptz, uuid) from public;
revoke all on function app.due_wanted(timestamptz, uuid) from public;
revoke all on function app.due_deals(timestamptz, uuid) from public;
revoke all on function app.due_reports(timestamptz, uuid) from public;
revoke all on function app.due_accounts(timestamptz, uuid) from public;
revoke all on function app.erase_listing(uuid, timestamptz) from public;
revoke all on function app.erase_wanted(uuid, timestamptz) from public;
revoke all on function app.drop_empty_conversation(uuid) from public;
revoke all on function app.purge_conversation(uuid, timestamptz) from public;
revoke all on function app.purge_deal(uuid) from public;
revoke all on function app.purge_report(uuid) from public;
revoke all on function app.retention_purge(text, integer, boolean) from public;
revoke all on function app.accounts_due() from public;
revoke all on function app.purge_account(uuid) from public;
grant execute on function app.retention_purge(text, integer, boolean) to souq_worker;
grant execute on function app.accounts_due() to souq_worker;
grant execute on function app.purge_account(uuid) to souq_worker;

-- ---------------------------------------------------------------------------------------------
-- 5 and 6. The functions of earlier tasks. Each is its last definition with the marked change.
-- ---------------------------------------------------------------------------------------------

drop function app.conversation_detail(uuid);
drop function app.member_deal_rows(uuid,uuid,text,text,uuid,integer);
drop function app.deal_detail(uuid);
drop function app.my_deals(text,text,uuid,integer);

-- An emptied conversation has no participant: every read and write of it answers NOT_FOUND.
create or replace function rls.is_conversation_participant(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1
      from public.conversation_member m
     where m.conversation_id = p_id
       and m.user_id = (select auth.uid())
       and exists (select 1 from public.conversation c
                    where c.id = m.conversation_id and c.archived_at is null)
  )
$function$;

-- No channel for an emptied conversation.
create or replace function app.realtime_topic_allowed(p_topic text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      join public.conversation c on c.id = m.conversation_id and c.archived_at is null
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
$function$;

-- DEC119 d: the two write again on the same item: the emptied row is used again, after the checks
-- of a new conversation (steps 3 to 5, the block trigger and RL06).
create or replace function app.start_conversation(p_listing uuid, p_wanted uuid)
 RETURNS TABLE(conversation_id uuid, created boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_reused boolean := false;
begin
  if pg_catalog.num_nonnulls(p_listing, p_wanted) <> 1 then
    perform app.raise_api_error('BAD_REQUEST');
  end if;

  -- 2. FR29: the caller's existing conversation on this context.
  if p_listing is not null then
    select c.id into v_existing
      from public.conversation c
     where c.listing_id = p_listing and c.buyer_id = v_member and c.archived_at is null;
  else
    select c.id into v_existing
      from public.conversation c
     where c.wanted_id = p_wanted and c.seller_id = v_member and c.archived_at is null;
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
    -- DEC119 d: the emptied conversation of the same two and the same item.
    update public.conversation c
       set archived_at = null, last_activity_at = v_now, version = c.version + 1
     where c.archived_at is not null and c.buyer_id = v_buyer and c.seller_id = v_seller
       and (c.listing_id = p_listing or c.wanted_id = p_wanted)
    returning c.id into v_id;
    v_reused := v_id is not null;
  end if;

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

  if not v_reused then
    insert into public.conversation_member (conversation_id, user_id, joined_at)
    values (v_id, v_buyer, v_now), (v_id, v_seller, v_now);
  end if;

  -- RL06 (DEC89): a new conversation only.
  v_key_hash := pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8'));
  perform app.rate_limit_take('RL06:hour', v_key_hash, 20, '1 hour');
  perform app.rate_limit_take('RL06:day', v_key_hash, 50, '1 day');

  return query select v_id, true;
end;
$function$;

-- DEC119 e: other_deleted, the other party's account is finally deleted.
create function app.conversation_detail(p_id uuid)
 RETURNS TABLE(conversation_id uuid, role text, context_type text, context_id uuid, title text, price_minor integer, is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid, thumbnail_ready boolean, context_status text, context_available boolean, current_price_minor integer, current_is_negotiable boolean, current_budget_minor integer, other_id uuid, other_display_name text, other_visible boolean, other_college_id uuid, other_college_key text, other_college_label_ar text, other_college_label_en text, other_joined_at timestamp with time zone, other_avatar_media_id uuid, last_seq bigint, my_last_read_seq bigint, unread_count integer, last_activity_at timestamp with time zone, has_pending_offer boolean, blocked boolean, blocked_by_me boolean, deal_open boolean, deal_exists boolean, deal_here boolean, other_deleted boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
                    and app.deal_status_at(d.status, d.expires_at, v_now) <> 'cancelled'),
         exists (select 1 from public.profile p
                  where p.id = r.other_id and p.deleted_at is not null)
    from app.conversation_rows(v_member, array[p_id]) r
    join public.conversation c on c.id = r.conversation_id;
end;
$function$;

-- DEC119 d: conversation_available, false once the deal's conversation is emptied.
create function app.member_deal_rows(p_member uuid, p_deal uuid, p_status text, p_after_key text, p_after_id uuid, p_limit integer)
 RETURNS TABLE(deal_id uuid, conversation_id uuid, message_id uuid, seller_id uuid, buyer_id uuid, status text, cancel_reason text, seller_confirmed_at timestamp with time zone, buyer_confirmed_at timestamp with time zone, completed_at timestamp with time zone, cancelled_at timestamp with time zone, expires_at timestamp with time zone, created_at timestamp with time zone, version integer, created_key text, role text, context_type text, context_id uuid, title text, price_minor integer, is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid, thumbnail_ready boolean, context_status text, context_available boolean, other_id uuid, other_display_name text, other_visible boolean, other_college_id uuid, other_college_key text, other_college_label_ar text, other_college_label_en text, other_joined_at timestamp with time zone, other_avatar_media_id uuid, conversation_available boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := app.app_now();
  v_after timestamptz;
  v_status public.deal_status;
  v_expired boolean;
begin
  if p_status is not null then
    if p_status not in ('pending', 'completed', 'cancelled', 'expired') then
      perform app.raise_api_error('BAD_REQUEST', 'status', 'invalid_value');
    end if;
    -- DEC107 b: expired is cancelled with timeout; cancelled is cancelled for another reason.
    v_expired := p_status = 'expired';
    v_status := case when p_status = 'expired' then 'cancelled' else p_status end::public.deal_status;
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
       and (v_status is distinct from 'cancelled'
            or (app.deal_reason_at(d.status, d.cancel_reason, d.expires_at, v_now)
                  is not distinct from 'timeout') = v_expired)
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
         r.other_college_label_en, r.other_joined_at, r.other_avatar_media_id,
         exists (select 1 from public.conversation c
                  where c.id = p.conversation_id and c.archived_at is null)
    from picked p
    join app.conversation_rows(
           p_member, (select pg_catalog.array_agg(distinct x.conversation_id) from picked x)) r
      on r.conversation_id = p.conversation_id
   order by p.created_at desc, p.id desc;
end;
$function$;

create function app.deal_detail(p_deal uuid)
 RETURNS TABLE(deal_id uuid, conversation_id uuid, message_id uuid, seller_id uuid, buyer_id uuid, status text, cancel_reason text, seller_confirmed_at timestamp with time zone, buyer_confirmed_at timestamp with time zone, completed_at timestamp with time zone, cancelled_at timestamp with time zone, expires_at timestamp with time zone, created_at timestamp with time zone, version integer, created_key text, role text, context_type text, context_id uuid, title text, price_minor integer, is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid, thumbnail_ready boolean, context_status text, context_available boolean, other_id uuid, other_display_name text, other_visible boolean, other_college_id uuid, other_college_key text, other_college_label_ar text, other_college_label_en text, other_joined_at timestamp with time zone, other_avatar_media_id uuid, conversation_available boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
         r.other_joined_at, r.other_avatar_media_id, r.conversation_available
    from app.member_deal_rows(v_member, p_deal, null, null, null, 1) r;
end;
$function$;

create function app.my_deals(p_status text, p_after_key text, p_after_id uuid, p_limit integer)
 RETURNS TABLE(deal_id uuid, conversation_id uuid, message_id uuid, seller_id uuid, buyer_id uuid, status text, cancel_reason text, seller_confirmed_at timestamp with time zone, buyer_confirmed_at timestamp with time zone, completed_at timestamp with time zone, cancelled_at timestamp with time zone, expires_at timestamp with time zone, created_at timestamp with time zone, version integer, created_key text, role text, context_type text, context_id uuid, title text, price_minor integer, is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid, thumbnail_ready boolean, context_status text, context_available boolean, other_id uuid, other_display_name text, other_visible boolean, other_college_id uuid, other_college_key text, other_college_label_ar text, other_college_label_en text, other_joined_at timestamp with time zone, other_avatar_media_id uuid, conversation_available boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
         r.other_joined_at, r.other_avatar_media_id, r.conversation_available
    from app.member_deal_rows(v_member, null, p_status, p_after_key, p_after_id, p_limit) r;
end;
$function$;

-- An erased listing or request is in no list, of its owner or of the staff.
create or replace function app.my_listings(p_status listing_status, p_after_key text, p_after_id uuid, p_limit integer)
 RETURNS TABLE(listing_id uuid, title text, description text, category_id uuid, category_key category_key, category_label_ar text, category_label_en text, condition item_condition, price_minor integer, is_negotiable boolean, status listing_status, previous_status listing_status, archive_reason archive_reason, sold_at timestamp with time zone, archived_at timestamp with time zone, restorable_until timestamp with time zone, moderation_hidden boolean, version integer, created_at timestamp with time zone, updated_at timestamp with time zone, sort_key text, image_ids uuid[], image_public_ready boolean[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
     and l.content_erased_at is null
     and (p_after_id is null or (t.at, l.id) < (v_after, p_after_id))
   order by t.at desc, l.id desc
   limit p_limit;
end;
$function$;

create or replace function app.owner_listing(p_id uuid)
 RETURNS TABLE(listing_id uuid, title text, description text, category_id uuid, category_key category_key, category_label_ar text, category_label_en text, condition item_condition, price_minor integer, is_negotiable boolean, status listing_status, previous_status listing_status, archive_reason archive_reason, sold_at timestamp with time zone, archived_at timestamp with time zone, restorable_until timestamp with time zone, moderation_hidden boolean, version integer, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
     and l.seller_id = v_member
     and l.content_erased_at is null;
end;
$function$;

create or replace function app.owner_wanted_rows(p_member uuid, p_id uuid, p_status wanted_status, p_after_key text, p_after_id uuid, p_limit integer)
 RETURNS TABLE(wanted_id uuid, title text, description text, category_id uuid, category_key category_key, category_label_ar text, category_label_en text, budget_minor integer, urgent boolean, status wanted_status, closed_reason wanted_closed_reason, first_closed_at timestamp with time zone, closed_at timestamp with time zone, reopen_count smallint, expires_at timestamp with time zone, reopen_available_until timestamp with time zone, moderation_hidden boolean, version integer, created_at timestamp with time zone, updated_at timestamp with time zone, sort_key text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
     and r.content_erased_at is null
     and (p_id is null or r.id = p_id)
     and (p_status is null or e.status = p_status)
     and (p_after_id is null or (e.sort_at, r.id) < (v_after, p_after_id))
   order by e.sort_at desc, r.id desc
   limit p_limit;
end;
$function$;

create or replace function app.public_wanted_visible(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1
      from public.wanted_request w
      join public.profile p on p.id = w.requester_id
     where w.id = p_id
       and w.moderation_hidden_at is null
       and w.content_erased_at is null
       and not p.hidden_from_public
       and p.deleted_at is null
  )
$function$;

create or replace function app.admin_contents(p_type text, p_moderation text, p_status listing_status, p_after_key text, p_after_id uuid, p_limit integer)
 RETURNS TABLE(content_id uuid, title text, rating smallint, price_minor integer, status text, hidden_at timestamp with time zone, notice_reason text, owner_id uuid, owner_name text, created_at timestamp with time zone, version integer, sort_key text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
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
       where p_type = 'listing' and l.content_erased_at is null
         and (p_status is null or l.status = p_status)
      union all
      select w.id, w.title, null, w.budget_minor,
             app.wanted_status_at(w.status, w.expires_at, v_now)::text,
             w.moderation_hidden_at, w.requester_id, w.created_at, w.version
        from public.wanted_request w
       where p_type = 'wanted' and w.content_erased_at is null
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
$function$;

create or replace function app.moderated_content(p_type text, p_id uuid)
 RETURNS TABLE(owner_id uuid, hidden_at timestamp with time zone, version integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_type = 'listing' then
    return query select l.seller_id, l.moderation_hidden_at, l.version
      from public.listing l where l.id = p_id and l.content_erased_at is null;
  elsif p_type = 'wanted' then
    return query select w.requester_id, w.moderation_hidden_at, w.version
      from public.wanted_request w where w.id = p_id and w.content_erased_at is null;
  elsif p_type = 'review' then
    return query select r.author_id, r.moderation_hidden_at, r.version
      from public.review r
      join public.deal d on d.id = r.deal_id
     where r.id = p_id
       and (r.moderation_hidden_at is not null
            or app.review_shown(r.deal_id, r.author_id, d.completed_at, app.app_now()));
  end if;
end;
$function$;

create or replace function app.admin_home_counts()
 RETURNS TABLE(open_reports integer, suspended integer, hidden_listings integer, hidden_wanted integer, hidden_reviews integer, moderator_active boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_staff uuid := app.staff_read_actor(false);
  v_now timestamptz := app.app_now();
begin
  return query
  select
    (select pg_catalog.count(*)::integer from public.report r
      where r.closed_at is null
        and app.report_reviewer_allowed(v_staff, r.reporter_id, r.target_user_id)),
    (select pg_catalog.count(*)::integer
       from public.account_control c
       join public.profile p on p.id = c.user_id
      where c.status = 'suspended'
        and app.account_state_at(c.status, c.suspended_until, v_now) = 'suspended'
        and p.deleted_at is null
        and app.admin_account_visible(v_staff, p.id)),
    (select pg_catalog.count(*)::integer from public.listing l
      where l.moderation_hidden_at is not null and l.content_erased_at is null
        and app.content_owner_visible(v_staff, l.seller_id)),
    (select pg_catalog.count(*)::integer from public.wanted_request w
      where w.moderation_hidden_at is not null and w.content_erased_at is null
        and app.content_owner_visible(v_staff, w.requester_id)),
    (select pg_catalog.count(*)::integer from public.review v
      where v.moderation_hidden_at is not null
        and app.content_owner_visible(v_staff, v.author_id)),
    exists (
      select 1 from public.role_grant g
       where g.role = 'moderator' and g.revoked_at is null
         and app.staff_available(g.user_id));
end;
$function$;

create or replace function app.report_target_now(p_type report_target_type, p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := app.app_now();
begin
  if p_type = 'listing' then
    if app.public_listing_visible(p_id) then return 'visible'; end if;
    if exists (select 1 from public.listing l where l.id = p_id and l.moderation_hidden_at is not null
                  and l.content_erased_at is null)
    then return 'hidden'; end if;
    return 'unavailable';
  elsif p_type = 'wanted' then
    if app.public_wanted_visible(p_id) then return 'visible'; end if;
    if exists (select 1 from public.wanted_request w
                where w.id = p_id and w.moderation_hidden_at is not null
                  and w.content_erased_at is null)
    then return 'hidden'; end if;
    return 'unavailable';
  elsif p_type = 'review' then
    if exists (select 1 from public.review r where r.id = p_id and r.moderation_hidden_at is not null)
    then return 'hidden'; end if;
    if app.review_public(p_id, v_now) then return 'visible'; end if;
    return 'unavailable';
  elsif p_type = 'user' then
    if exists (select 1 from public.profile p
                where p.id = p_id and not p.hidden_from_public and p.deleted_at is null)
    then return 'visible'; end if;
    return 'unavailable';
  end if;
  return null;
end;
$function$;

-- DEC119 h: an account with a live management role is refused; the role is revoked first. The lock
-- on account_control comes first, as in the granting of a role.
create or replace function app.request_account_deletion()
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid := app.actor_id();
  v_now timestamptz := app.app_now();
  v_limited boolean;
  v_status public.account_status;
  v_suspended_until timestamptz;
  v_deletion_requested_at timestamptz;
begin
  perform 1 from app.session_context();
  v_limited := app.limited_session();
  if v_limited then
    perform app.raise_api_error('RECOVERY_SESSION_ONLY');
  end if;

  select c.status, c.suspended_until, c.deletion_requested_at
    into v_status, v_suspended_until, v_deletion_requested_at
    from public.account_control c
   where c.user_id = v_id
     for update;
  if not found then
    perform app.raise_api_error('UNAUTHENTICATED');
  end if;
  if v_deletion_requested_at is not null then
    perform app.raise_api_error('DELETION_PENDING');
  end if;
  if v_status = 'banned' or (v_status = 'suspended' and v_suspended_until > v_now) then
    perform app.raise_api_error('ACCOUNT_RESTRICTED');
  end if;
  if app.holds_staff_role(v_id, false) then
    perform app.raise_api_error('STAFF_ROLE_ACTIVE');
  end if;
  if not exists (
    select 1 from auth.users u where u.id = v_id and u.email_confirmed_at is not null
  ) then
    perform app.raise_api_error('EMAIL_NOT_CONFIRMED');
  end if;

  update public.account_control c
     set deletion_requested_at = v_now,
         version = c.version + 1,
         updated_at = v_now
   where c.user_id = v_id;
  perform app.cancel_pending_for_account(v_id, 'account_restricted');
  perform app.audit('account.deletion_requested', 'profile', v_id);
  -- SEC11: the in-app notice now; its required email is built in task 3.8 (owner condition).
  perform app.notify(
    v_id,
    'account.deletion_requested',
    'account',
    v_id,
    'account.deletion_requested:' || pg_catalog.floor(pg_catalog.date_part('epoch', v_now))::bigint
  );
  return v_now;
end;
$function$;

revoke all on function app.conversation_detail(uuid) from public;
grant execute on function app.conversation_detail(uuid) to souq_web;
revoke all on function app.member_deal_rows(uuid,uuid,text,text,uuid,integer) from public;
revoke all on function app.deal_detail(uuid) from public;
grant execute on function app.deal_detail(uuid) to souq_web;
revoke all on function app.my_deals(text,text,uuid,integer) from public;
grant execute on function app.my_deals(text,text,uuid,integer) to souq_web;
