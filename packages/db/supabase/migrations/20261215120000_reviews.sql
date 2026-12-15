-- Task 6.2 (plan/task-6.2.md, DEC108): reviews. FR47, FR14, BR18, DEC16, DEC33, DEC49, DEC88,
-- DEC108, API071, API019, API067/API068 (the review columns of a deal), TC19, TC50, TC51, TC80.
--  1. public.review: one review per party per completed deal (UNIQUE (deal_id, author_id)), its
--     subject the other party (never the body), integer stars 1 to 5, an optional comment of
--     1-500 code points (NFC, trimmed). It never changes and is never deleted by its author
--     (DEC108 h): only the moderation columns change (task 7.5); the purge comes with 8.1.
--  2. DEC108 a: a review is shown (to the public and to its subject) once both parties reviewed,
--     or 14 days after the deal's completion, whichever comes first; computed at read time
--     (app.review_shown), so no job is needed. Counts and averages use shown, unhidden reviews.
--  3. app.create_review() (API071): a party of a deal completed now, within 30 days of
--     completed_at (BR18), with an Idempotency-Key. A block does not stop it (DEC108 c).
--  4. Reads: app.deal_reviews_for() (the reader's own review and the received one, per deal),
--     app.member_ratings() (count and average of visible profiles), app.profile_reviews()
--     (API019, the author per DEC108 d: a deleted account is «عضو سابق», a hidden one its name).
--  5. review.received: in-app, fixed text, the deal as destination; the reviews email group
--     (off by default, DEC49).
-- No rating or comment goes to notifications, email, events, logs or audit.

-- 1a. The review. RLS on and no grant (DEC77): the server reads it through app functions.
create table public.review (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.deal (id),
  author_id uuid not null references public.profile (id),
  subject_id uuid not null references public.profile (id),
  -- The subject's role in the deal (DEC108 b: «كبائع» or «كمشترٍ»).
  subject_role text not null,
  rating smallint not null,
  comment text,
  moderation_hidden_at timestamptz,
  moderation_reason text,
  created_at timestamptz not null default app.app_now(),
  version integer not null default 1,
  -- BR18, TC51: one review per party per deal.
  constraint review_once unique (deal_id, author_id),
  -- BR18, TC19: never oneself.
  constraint review_parties check (author_id <> subject_id),
  constraint review_subject_role check (subject_role in ('seller', 'buyer')),
  -- TC50: integer stars 1 to 5.
  constraint review_rating check (rating between 1 and 5),
  -- DEC108 e: 1-500 code points after NFC and trimming, no control or bidi override characters.
  constraint review_comment_rules check (
    comment is null or (
      comment = app.normalize_text(comment)
      and pg_catalog.strpos(comment, E'\r') = 0
      and pg_catalog.char_length(comment) between 1 and 500
      and comment !~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!'
    )
  ),
  -- Hidden by moderation only with its reason (TC51, task 7.5).
  constraint review_moderation check ((moderation_hidden_at is null) = (moderation_reason is null)),
  constraint review_version check (version >= 1)
);
alter table public.review enable row level security;
comment on table public.review is
  'Task 6.2, FR47, BR18, DEC108: one immutable review per party per completed deal (RLS on, no grant, DEC77).';

create index review_subject_list on public.review (subject_id, created_at desc, id desc);

-- 1b. The binding: the deal is completed, the author is one of its parties and the subject the
-- other, in the subject's role. Reads tables, so security definer, no grant.
create function app.review_binding()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deal record;
begin
  select d.seller_id, d.buyer_id, d.status into v_deal
    from public.deal d where d.id = new.deal_id;
  if not found or v_deal.status <> 'completed'
     or not (
       (new.author_id = v_deal.seller_id and new.subject_id = v_deal.buyer_id
          and new.subject_role = 'buyer')
       or (new.author_id = v_deal.buyer_id and new.subject_id = v_deal.seller_id
          and new.subject_role = 'seller')
     ) then
    raise exception using
      errcode = '23514',
      message = 'a review belongs to a completed deal, from one party about the other',
      constraint = 'review_binding';
  end if;
  return new;
end;
$$;
comment on function app.review_binding() is
  'Task 6.2, BR18, TC19: a review is from one party of a completed deal about the other.';
create trigger review_binding
  before insert on public.review
  for each row execute function app.review_binding();

-- 1c. DEC108 h, TC51: a review never changes, except its moderation columns with its version
-- (task 7.5), and its author never deletes it (task 8.1 brings the retention purge).
create function app.review_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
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
comment on function app.review_guard() is
  'Task 6.2, DEC108 h, TC51: a review is immutable; only moderation changes it, with its version.';
create trigger review_guard
  before update or delete on public.review
  for each row execute function app.review_guard();

-- 1d. DEC108 f: the event. Fixed text (BR38), the deal as its destination, the reviews email
-- group (off by default, DEC49, DEC65).
insert into app.notification_event (event_type, email) values ('review.received', 'reviews');

-- 2a. DEC108 a: when a review becomes shown without the other party's review. Internal.
create function app.review_publishes_at(p_completed_at timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select p_completed_at + interval '14 days'
$$;
comment on function app.review_publishes_at(timestamptz) is
  'Task 6.2, DEC108 a: fourteen days after the deal''s completion.';

-- 2b. DEC108 a: whether a review of a deal by an author is shown now: the other party reviewed
-- too, or fourteen days passed since completion. Internal.
create function app.review_shown(
  p_deal uuid,
  p_author uuid,
  p_completed_at timestamptz,
  p_now timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_now >= app.review_publishes_at(p_completed_at)
      or exists (select 1 from public.review r
                  where r.deal_id = p_deal and r.author_id <> p_author)
$$;
comment on function app.review_shown(uuid, uuid, timestamptz, timestamptz) is
  'Task 6.2, DEC108 a: a review is shown once both parties reviewed or 14 days after completion.';

-- 2c. Whether a review counts and shows publicly now (DEC108 a, TC80): shown, not hidden by
-- moderation. Internal.
create function app.review_public(p_review uuid, p_now timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.review r
      join public.deal d on d.id = r.deal_id
     where r.id = p_review
       and r.moderation_hidden_at is null
       and app.review_shown(r.deal_id, r.author_id, d.completed_at, p_now)
  )
$$;
comment on function app.review_public(uuid, timestamptz) is
  'Task 6.2, DEC108 a, TC80: a review counts and shows publicly (shown, not hidden by moderation).';

-- 3. API071 (FR47, BR18, DEC16, DEC33, DEC108, TC19, TC50, TC51). Order:
--  1. app.assert_active_member(), the Idempotency-Key's saved result (a retry returns the review;
--     another body with the same key is IDEMPOTENCY_CONFLICT).
--  2. The rating (1 to 5) and the comment (already NFC and trimmed by the server; at most 500).
--  3. The deal of a party (else NOT_FOUND); chapter 07: both account rows FOR SHARE in id order,
--     the pair, the deal FOR UPDATE (the two reviews of a deal are written one after the other).
--  4. Completed now (STATE_CONFLICT), within 30 days of completion (DEADLINE_PASSED), not
--     reviewed yet (STATE_CONFLICT; review_once is the guarantee). A block does not stop it
--     (DEC108 c).
--  5. The review about the other party, and the subject's in-app notice (DEC108 f).
create function app.create_review(
  p_deal uuid,
  p_rating integer,
  p_comment text,
  p_key uuid
)
returns table (review_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_route constant text := 'POST /api/deals/{id}/reviews';
  v_prior jsonb;
  v_deal record;
  v_subject uuid;
  v_id uuid;
begin
  if p_deal is null or p_key is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  v_prior := app.idempotency_claim(v_route, p_key,
    pg_catalog.jsonb_build_object('deal_id', p_deal, 'rating', p_rating, 'comment', p_comment));
  if v_prior is not null then
    return query select (v_prior ->> 'review_id')::uuid, false;
    return;
  end if;

  -- 2. TC50.
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    perform app.raise_api_error('VALIDATION_FAILED', 'rating', 'out_of_range');
  end if;
  if p_comment is not null and (
       p_comment <> app.normalize_text(p_comment)
       or pg_catalog.char_length(p_comment) not between 1 and 500) then
    perform app.raise_api_error('VALIDATION_FAILED', 'comment', 'invalid_value');
  end if;

  -- 3. A party only.
  select d.id, d.seller_id, d.buyer_id, d.status, d.expires_at, d.completed_at into v_deal
    from public.deal d
   where d.id = p_deal
     and (d.seller_id = v_member or d.buyer_id = v_member);
  if not found then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  perform 1
     from public.account_control a
    where a.user_id in (v_deal.seller_id, v_deal.buyer_id)
    order by a.user_id
      for share;
  perform app.lock_pair(v_deal.seller_id, v_deal.buyer_id);
  perform 1 from public.deal d where d.id = p_deal for update;

  -- 4. BR18, DEC16.
  if app.deal_status_at(v_deal.status, v_deal.expires_at, v_now) <> 'completed' then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;
  if v_now > v_deal.completed_at + interval '30 days' then
    perform app.raise_api_error('DEADLINE_PASSED');
  end if;
  if exists (select 1 from public.review r where r.deal_id = p_deal and r.author_id = v_member) then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  -- 5. The subject is the other party, never the body.
  v_subject := case when v_member = v_deal.seller_id then v_deal.buyer_id else v_deal.seller_id end;
  insert into public.review (deal_id, author_id, subject_id, subject_role, rating, comment,
                             created_at)
  values (p_deal, v_member, v_subject,
          case when v_subject = v_deal.seller_id then 'seller' else 'buyer' end,
          p_rating, p_comment, v_now)
  returning id into v_id;

  perform app.notify(v_subject, 'review.received', 'deal', p_deal,
    'review.received:' || v_id::text);

  perform app.idempotency_complete(v_route, p_key,
    pg_catalog.jsonb_build_object('review_id', v_id));
  return query select v_id, true;
end;
$$;
comment on function app.create_review(uuid, integer, text, uuid) is
  'Task 6.2, API071, FR47, BR18, DEC108: one review by a party of a completed deal about the other, within 30 days.';
grant execute on function app.create_review(uuid, integer, text, uuid) to souq_web;

-- 4a. API067, API068, API071 (DEC108 a): for each given deal of the session member, its own
-- review (with when it shows) and the other party's: whether one arrived, and its content only
-- once shown. A deal of others gives no row.
create function app.deal_reviews_for(p_deals uuid[])
returns table (
  deal_id uuid,
  mine_id uuid,
  mine_rating smallint,
  mine_comment text,
  mine_created_at timestamptz,
  mine_shown boolean,
  publishes_at timestamptz,
  received boolean,
  received_shown boolean,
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
              else app.review_shown(d.id, m.author_id, d.completed_at, v_now) end,
         case when d.completed_at is null then null
              else app.review_publishes_at(d.completed_at) end,
         o.id is not null,
         o.id is not null and app.review_shown(d.id, o.author_id, d.completed_at, v_now),
         case when o.id is not null and app.review_shown(d.id, o.author_id, d.completed_at, v_now)
              then o.rating end,
         case when o.id is not null and app.review_shown(d.id, o.author_id, d.completed_at, v_now)
              then o.comment end,
         case when o.id is not null and app.review_shown(d.id, o.author_id, d.completed_at, v_now)
              then o.created_at end
    from public.deal d
    left join public.review m on m.deal_id = d.id and m.author_id = v_member
    left join public.review o on o.deal_id = d.id and o.author_id <> v_member
   where d.id = any(p_deals)
     and (d.seller_id = v_member or d.buyer_id = v_member);
end;
$$;
comment on function app.deal_reviews_for(uuid[]) is
  'Task 6.2, API067, API068, DEC108 a: the session member''s review of each of their deals and the received one (content once shown).';
grant execute on function app.deal_reviews_for(uuid[]) to souq_web;

-- 4b. FR14, TC80, DEC108 a, b: the count and the average (one decimal) of the public reviews each
-- visible profile received, as seller and buyer together. A hidden or deleted profile gives no
-- row (DEC88). Public.
create function app.member_ratings(p_profiles uuid[])
returns table (profile_id uuid, rating_count integer, rating_average numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
begin
  return query
  select p.id,
         pg_catalog.count(r.id)::integer,
         pg_catalog.round(pg_catalog.avg(r.rating), 1)
    from public.profile p
    left join public.review r
      on r.subject_id = p.id and app.review_public(r.id, v_now)
   where p.id = any(p_profiles)
     and app.public_profile_visible(p.id)
   group by p.id;
end;
$$;
comment on function app.member_ratings(uuid[]) is
  'Task 6.2, FR14, TC80, DEC108: the count and average of the public reviews of visible profiles.';
grant execute on function app.member_ratings(uuid[]) to souq_web;

-- 4c. API019 (FR14, FR47, TC80, DEC88, DEC108): one page of the public reviews a visible profile
-- received, newest first (created_at desc, id desc; the cursor is the last row's (created_at as
-- text, id)). DEC108 d, the author: a deleted account is «عضو سابق» (no id, name or picture); a
-- hidden one (suspended, banned, awaiting deletion) its name only; else its public summary.
create function app.profile_reviews(
  p_profile uuid,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  review_id uuid,
  deal_id uuid,
  rating smallint,
  comment text,
  subject_role text,
  created_at timestamptz,
  created_key text,
  author_state text,
  author_id uuid,
  author_display_name text,
  author_avatar_media_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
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
  if p_profile is null or not app.public_profile_visible(p_profile) then
    return;
  end if;

  return query
  select r.id, r.deal_id, r.rating, r.comment, r.subject_role, r.created_at,
         r.created_at::text,
         case when a.deleted_at is not null then 'deleted'
              when not app.public_profile_visible(a.id) then 'hidden'
              else 'visible' end,
         case when app.public_profile_visible(a.id) then a.id end,
         case when a.deleted_at is null then a.display_name end,
         case when app.public_profile_visible(a.id) then app.public_avatar(a.id) end
    from public.review r
    join public.profile a on a.id = r.author_id
   where r.subject_id = p_profile
     and app.review_public(r.id, v_now)
     and (p_after_id is null or (r.created_at, r.id) < (v_after, p_after_id))
   order by r.created_at desc, r.id desc
   limit p_limit;
end;
$$;
comment on function app.profile_reviews(uuid, text, uuid, integer) is
  'Task 6.2, API019, FR14, FR47, TC80, DEC88, DEC108: one page of a visible profile''s public reviews with their authors.';
grant execute on function app.profile_reviews(uuid, text, uuid, integer) to souq_web;
