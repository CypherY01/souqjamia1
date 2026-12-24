-- Task 7.2 (plan/task-7.2.md, DEC110): member reports. API073 to API075 and API041's report_id
-- (FR43, FR45, BR17, SEC09, RL10, DEC12, DEC43, DEC60, TC18, TC48, TC76).
--  1. public.report and public.report_evidence. RLS on, no grant. The reason fits the target
--     type (DEC110 n, CHECK report_reason_fits through app.report_reason_allowed); «سبب آخر» needs
--     details of 10 code points at least (UC15).
--  2. app.create_report() (API073): one report of the session member about a target they see,
--     never themselves; the same target again within 24 hours returns the first report (DEC110 b);
--     RL10 is 10 new reports in a moving 24 hours (DEC110 c); the evidence is captured in the same
--     transaction (DEC43, DEC60, DEC110 e). No notice to anyone (BR17, DEC110 z). The audit has
--     report.created without reason, details or evidence.
--  3. app.my_reports() and app.my_report() (API074, API075): the reporter's own reports, in the
--     reporter's words (received, in_review, closed with its outcome; section 6.3), with the
--     target_label saved at submission (DEC110 w), never the evidence or the reviewer.
--  4. app.report_media_access() (API041 report_id, SEC09, DEC110 t): the private w1200 key of an
--     evidence image, for the owner and the moderator in a live admin session only; each access
--     is audited as report.evidence_viewed, with no content.
--  5. app.deal_received_review_ids(): the id of the other party's shown review of a deal, so the
--     deal page can offer «أبلغ» on it (DEC110 k).
--  6. RET05: media.cleanup never deletes an image held by the evidence of an open report, or of
--     one closed less than 365 days ago (images are referenced, never copied: DEC110 e).
-- Privacy: details and evidence never go to email, logs, notifications or the audit.

-- 1a. DEC110 n: which reasons fit which target type. Immutable, for the CHECK and the function.
create function app.report_reason_allowed(
  p_type public.report_target_type,
  p_reason public.report_reason
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_reason::text
           when 'misleading_price' then p_type::text in ('listing', 'wanted')
           when 'illegal_goods' then p_type::text in ('listing', 'wanted', 'conversation', 'message')
           when 'spam' then p_type::text <> 'review'
           else true
         end
$$;
comment on function app.report_reason_allowed(public.report_target_type, public.report_reason) is
  'DEC110 n: whether a report reason fits a target type (misleading_price, illegal_goods, spam).';
revoke all on function app.report_reason_allowed(public.report_target_type, public.report_reason)
  from public;

-- 1b. One report. target_user_id is the member behind the target (task 7.3's queue and
-- decisions); target_label what the reporter saw, to tell their reports apart (DEC110 w).
create table public.report (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profile (id),
  target_type public.report_target_type not null,
  target_id uuid not null,
  target_user_id uuid references public.profile (id),
  reason public.report_reason not null,
  details text,
  target_label text,
  status public.report_status not null default 'received',
  assigned_to uuid references public.profile (id),
  closed_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default app.app_now(),
  updated_at timestamptz not null default app.app_now(),
  constraint report_reason_fits check (app.report_reason_allowed(target_type, reason)),
  constraint report_details_rules check (
    details is null or (
      details = app.normalize_text(details)
      and pg_catalog.strpos(details, E'\r') = 0
      and pg_catalog.char_length(details) between 1 and 2000
      and details !~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!'
    )
  ),
  -- UC15: «سبب آخر» needs details of 10 code points at least.
  constraint report_other_details check (
    reason <> 'other' or (details is not null and pg_catalog.char_length(details) >= 10)
  ),
  constraint report_label_length check (
    target_label is null or pg_catalog.char_length(target_label) between 1 and 200
  ),
  constraint report_closed check (
    (status in ('actioned', 'dismissed')) = (closed_at is not null)
  ),
  constraint report_not_self check (target_user_id is null or target_user_id <> reporter_id),
  constraint report_version check (version >= 1)
);
alter table public.report enable row level security;
comment on table public.report is
  'Task 7.2, FR45, DEC110: a member''s report about a target (RLS on, no grant, DEC77).';
-- «بلاغاتي», newest first (API074), and DEC110 b's same target within 24 hours.
create index report_reporter_created on public.report (reporter_id, created_at desc, id desc);
create index report_reporter_target
  on public.report (reporter_id, target_type, target_id, created_at desc);
-- Task 7.3's queue.
create index report_status_created on public.report (status, created_at);

-- 1c. The evidence of a report (DEC43, DEC60, DEC110 e): one row per item, text only, with the
-- references of its images. content is the snapshot as JSON; message_seq and is_reported for
-- messages only.
create table public.report_evidence (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.report (id),
  position smallint not null,
  captured_at timestamptz not null,
  content jsonb not null,
  message_seq bigint,
  is_reported boolean not null default false,
  media_ids uuid[] not null default '{}',
  constraint report_evidence_position unique (report_id, position),
  constraint report_evidence_position_range check (position between 1 and 11),
  constraint report_evidence_media_count check (pg_catalog.cardinality(media_ids) <= 10)
);
alter table public.report_evidence enable row level security;
comment on table public.report_evidence is
  'Task 7.2, DEC43, DEC60, DEC110 e: the evidence of a report, text and image references (RLS on, no grant).';
-- RET05 hold and API041's check: which reports reference an image.
create index report_evidence_media on public.report_evidence using gin (media_ids);

-- 1d. A report and its evidence change only through the functions of tasks 7.2, 7.3 and 8.1:
-- the evidence never changes (TC48: what the reviewer reads is what the reporter saw).
create function app.report_evidence_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0001', message = 'report evidence never changes';
end;
$$;
revoke all on function app.report_evidence_guard() from public;
create trigger report_evidence_no_update
  before update on public.report_evidence
  for each row execute function app.report_evidence_guard();

-- 2a. The JSON of one message for the evidence (internal): its type, sender and text, and for an
-- offer or a deal card its amount and state.
create function app.report_message_content(p_message uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
           'type', m.type::text,
           'sender_id', m.sender_id,
           'body', m.body,
           'created_at', m.created_at,
           'offer_amount_minor', o.amount_minor,
           'offer_status', o.status::text,
           'deal_status', d.status::text))
    from public.message m
    left join public.offer o on o.message_id = m.id
    left join public.deal d on d.message_id = m.id
   where m.id = p_message
$$;
revoke all on function app.report_message_content(uuid) from public;

-- 2b. The images of a message in order (internal).
create function app.report_message_media(p_message uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(t.media_id order by t.position), '{}')
    from public.message_attachment t
   where t.message_id = p_message
$$;
revoke all on function app.report_message_media(uuid) from public;

-- 2c. DEC110 l: whether the reporter may block the member behind the report now: a member they
-- share a conversation with (DEC95 a) and have not blocked. Internal.
create function app.report_can_block(p_member uuid, p_other uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_other is not null
     and p_other <> p_member
     and app.shares_conversation(p_member, p_other)
     and not exists (select 1 from public.block b
                      where b.blocker_id = p_member and b.blocked_id = p_other)
$$;
revoke all on function app.report_can_block(uuid, uuid) from public;

-- 2d. API073. Order:
--  1. app.assert_active_member() (an active member who acknowledged the current policies), then
--     the Idempotency-Key's saved result (a retry returns the same report).
--  2. The input: type and reason given (BAD_REQUEST), the reason fits the type (VALIDATION_FAILED
--     reason not_allowed_for_target, DEC110 n), the details (already NFC and trimmed by the server;
--     required from 10 code points with «سبب آخر»).
--  3. The target as the reporter sees it (DEC110 d): an unknown, hidden or unseen target is the
--     same NOT_FOUND; the reporter's own content is SELF_ACTION. A block does not stop a report
--     (DEC12). The member behind it, and its label (DEC110 w).
--  4. Chapter 07: the reporter's profile FOR UPDATE (the 24 hours check and RL10 are serialized
--     per reporter), then the target row FOR SHARE (a stable snapshot).
--  5. The same target within 24 hours: the first report, uncounted (DEC110 b).
--  6. RL10: 10 new reports in the moving 24 hours (DEC110 c), RATE_LIMITED with the wait.
--  7. The report, its evidence, report.created in the audit; no notice (BR17).
create function app.create_report(
  p_target_type text,
  p_target_id uuid,
  p_reason text,
  p_details text,
  p_key uuid
)
returns table (
  report_id uuid,
  status text,
  created boolean,
  duplicate boolean,
  can_block boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_route constant text := 'POST /api/reports';
  v_prior jsonb;
  v_type public.report_target_type;
  v_reason public.report_reason;
  v_other uuid;
  v_label text;
  v_conversation uuid;
  v_seq bigint;
  v_existing uuid;
  v_oldest timestamptz;
  v_count integer;
  v_id uuid;
  v_row record;
begin
  -- 1.
  if p_target_type is null or p_target_id is null or p_reason is null or p_key is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  v_prior := app.idempotency_claim(v_route, p_key,
    pg_catalog.jsonb_build_object('target_type', p_target_type, 'target_id', p_target_id,
      'reason', p_reason, 'details', p_details));
  if v_prior is not null then
    return query select (v_prior ->> 'report_id')::uuid, 'received'::text, false,
      (v_prior ->> 'duplicate')::boolean,
      app.report_can_block(v_member, (v_prior ->> 'other_id')::uuid)
        and (v_prior ->> 'target_type') in ('conversation', 'message', 'user');
    return;
  end if;

  -- 2.
  if p_target_type not in ('listing', 'wanted', 'conversation', 'message', 'review', 'user') then
    perform app.raise_api_error('BAD_REQUEST', 'target_type', 'invalid_value');
  end if;
  if p_reason not in ('inappropriate_content', 'fraud', 'illegal_goods', 'harassment', 'spam',
                      'misleading_price', 'other') then
    perform app.raise_api_error('BAD_REQUEST', 'reason', 'invalid_value');
  end if;
  v_type := p_target_type::public.report_target_type;
  v_reason := p_reason::public.report_reason;
  if not app.report_reason_allowed(v_type, v_reason) then
    perform app.raise_api_error('VALIDATION_FAILED', 'reason', 'not_allowed_for_target');
  end if;
  if p_details is not null and (
       p_details <> app.normalize_text(p_details)
       or pg_catalog.strpos(p_details, E'\r') > 0
       or p_details ~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!') then
    perform app.raise_api_error('VALIDATION_FAILED', 'details', 'invalid_format');
  end if;
  if p_details is not null and pg_catalog.char_length(p_details) > 2000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'details', 'too_big');
  end if;
  if v_reason = 'other' and p_details is null then
    perform app.raise_api_error('VALIDATION_FAILED', 'details', 'required');
  end if;
  if v_reason = 'other' and pg_catalog.char_length(p_details) < 10 then
    perform app.raise_api_error('VALIDATION_FAILED', 'details', 'too_small');
  end if;

  -- 3. The target as the reporter sees it.
  if v_type = 'listing' then
    select l.seller_id, l.title into v_other, v_label from public.listing l where l.id = p_target_id;
    if found and v_other = v_member then
      perform app.raise_api_error('SELF_ACTION');
    end if;
    if not found or not app.public_listing_visible(p_target_id) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
  elsif v_type = 'wanted' then
    select w.requester_id, w.title into v_other, v_label
      from public.wanted_request w where w.id = p_target_id;
    if found and v_other = v_member then
      perform app.raise_api_error('SELF_ACTION');
    end if;
    if not found or not app.public_wanted_visible(p_target_id) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
  elsif v_type = 'conversation' then
    if not rls.is_conversation_participant(p_target_id) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
    select case when c.buyer_id = v_member then c.seller_id else c.buyer_id end
      into v_other from public.conversation c where c.id = p_target_id;
    select p.display_name into v_label from public.profile p where p.id = v_other;
    v_conversation := p_target_id;
  elsif v_type = 'message' then
    select m.conversation_id, m.sender_id, m.message_seq, m.type::text as type into v_row
      from public.message m where m.id = p_target_id;
    if not found or not rls.is_conversation_participant(v_row.conversation_id) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
    if v_row.sender_id = v_member then
      perform app.raise_api_error('SELF_ACTION');
    end if;
    -- DEC110 y: the other party's text and image messages only.
    if v_row.type not in ('text', 'image') then
      perform app.raise_api_error('NOT_FOUND');
    end if;
    v_other := v_row.sender_id;
    v_conversation := v_row.conversation_id;
    v_seq := v_row.message_seq;
    select p.display_name into v_label from public.profile p where p.id = v_other;
  elsif v_type = 'review' then
    select r.author_id, r.subject_id, ap.display_name, ap.deleted_at, sp.hidden_from_public,
           sp.deleted_at as subject_deleted_at
      into v_row
      from public.review r
      join public.profile ap on ap.id = r.author_id
      join public.profile sp on sp.id = r.subject_id
     where r.id = p_target_id;
    if found and v_row.author_id = v_member then
      perform app.raise_api_error('SELF_ACTION');
    end if;
    -- DEC110 d: shown only (DEC108 a), on a visible profile or the reporter's own deal page.
    if not found
       or not app.review_public(p_target_id, v_now)
       or not (v_row.subject_id = v_member
               or (not v_row.hidden_from_public and v_row.subject_deleted_at is null)) then
      perform app.raise_api_error('NOT_FOUND');
    end if;
    v_other := v_row.author_id;
    v_label := case when v_row.deleted_at is null then v_row.display_name end;
  else
    if p_target_id = v_member then
      perform app.raise_api_error('SELF_ACTION');
    end if;
    select p.id, p.display_name into v_other, v_label
      from public.profile p
     where p.id = p_target_id and not p.hidden_from_public and p.deleted_at is null;
    if not found then
      perform app.raise_api_error('NOT_FOUND');
    end if;
  end if;

  -- 4. Chapter 07: the reporter, then the target.
  perform 1 from public.profile p where p.id = v_member for update;
  if v_type = 'listing' then
    perform 1 from public.listing l where l.id = p_target_id for share;
  elsif v_type = 'wanted' then
    perform 1 from public.wanted_request w where w.id = p_target_id for share;
  elsif v_type in ('conversation', 'message') then
    perform 1 from public.conversation c where c.id = v_conversation for share;
  elsif v_type = 'review' then
    perform 1 from public.review r where r.id = p_target_id for share;
  end if;

  -- 5. DEC110 b: the same target within 24 hours, whatever the reason.
  select r.id into v_existing
    from public.report r
   where r.reporter_id = v_member and r.target_type = v_type and r.target_id = p_target_id
     and r.created_at > v_now - interval '24 hours'
   order by r.created_at desc
   limit 1;
  if v_existing is not null then
    perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object(
      'report_id', v_existing, 'duplicate', true, 'other_id', v_other,
      'target_type', p_target_type));
    return query select v_existing, 'received'::text, false, true,
      app.report_can_block(v_member, v_other) and v_type in ('conversation', 'message', 'user');
    return;
  end if;

  -- 6. RL10 (DEC110 c): 10 new reports in the moving 24 hours.
  select pg_catalog.count(*)::integer, pg_catalog.min(r.created_at) into v_count, v_oldest
    from public.report r
   where r.reporter_id = v_member and r.created_at > v_now - interval '24 hours';
  if v_count >= 10 then
    perform app.raise_rate_limited(greatest(1, pg_catalog.ceil(pg_catalog.date_part('epoch',
      v_oldest + interval '24 hours' - v_now)))::integer);
  end if;

  -- 7. The report and its evidence.
  insert into public.report (reporter_id, target_type, target_id, target_user_id, reason, details,
                             target_label, created_at, updated_at)
  values (v_member, v_type, p_target_id, v_other, v_reason, p_details,
          nullif(pg_catalog.left(v_label, 200), ''), v_now, v_now)
  returning id into v_id;

  if v_type = 'listing' then
    insert into public.report_evidence (report_id, position, captured_at, content, media_ids)
    select v_id, 1, v_now,
           pg_catalog.jsonb_build_object('title', l.title, 'description', l.description,
             'price_minor', l.price_minor, 'is_negotiable', l.is_negotiable,
             'category', c.key::text, 'condition', l.condition::text, 'status', l.status::text,
             'seller_id', l.seller_id),
           coalesce((select pg_catalog.array_agg(i.media_id order by i.position)
                       from public.listing_image i where i.listing_id = l.id), '{}')
      from public.listing l
      join public.category c on c.id = l.category_id
     where l.id = p_target_id;
  elsif v_type = 'wanted' then
    insert into public.report_evidence (report_id, position, captured_at, content)
    select v_id, 1, v_now,
           pg_catalog.jsonb_build_object('title', w.title, 'description', w.description,
             'budget_minor', w.budget_minor, 'category', c.key::text,
             'status', app.wanted_status_at(w.status, w.expires_at, v_now)::text,
             'requester_id', w.requester_id)
      from public.wanted_request w
      join public.category c on c.id = w.category_id
     where w.id = p_target_id;
  elsif v_type = 'review' then
    insert into public.report_evidence (report_id, position, captured_at, content)
    select v_id, 1, v_now,
           pg_catalog.jsonb_build_object('rating', r.rating, 'comment', r.comment,
             'author_id', r.author_id, 'subject_id', r.subject_id, 'deal_id', r.deal_id)
      from public.review r
     where r.id = p_target_id;
  elsif v_type = 'user' then
    insert into public.report_evidence (report_id, position, captured_at, content, media_ids)
    select v_id, 1, v_now,
           pg_catalog.jsonb_build_object('display_name', p.display_name, 'user_id', p.id),
           case when p.avatar_id is null then '{}'::uuid[] else array[p.avatar_id] end
      from public.profile p
     where p.id = p_target_id;
  elsif v_type = 'conversation' then
    -- DEC60: the last 10 messages with their images.
    insert into public.report_evidence (report_id, position, captured_at, content, message_seq,
                                        is_reported, media_ids)
    select v_id, (pg_catalog.row_number() over (order by x.message_seq))::smallint, v_now,
           app.report_message_content(x.id), x.message_seq, false,
           app.report_message_media(x.id)
      from (select m.id, m.message_seq from public.message m
             where m.conversation_id = v_conversation
             order by m.message_seq desc limit 10) x;
  else
    -- DEC43: the 10 messages before as text only, then the reported one with its images.
    insert into public.report_evidence (report_id, position, captured_at, content, message_seq,
                                        is_reported, media_ids)
    select v_id, (pg_catalog.row_number() over (order by x.message_seq))::smallint, v_now,
           app.report_message_content(x.id), x.message_seq, false, '{}'
      from (select m.id, m.message_seq from public.message m
             where m.conversation_id = v_conversation and m.message_seq < v_seq
             order by m.message_seq desc limit 10) x;
    insert into public.report_evidence (report_id, position, captured_at, content, message_seq,
                                        is_reported, media_ids)
    select v_id,
           (select pg_catalog.count(*) + 1 from public.report_evidence e
             where e.report_id = v_id)::smallint,
           v_now, app.report_message_content(p_target_id), v_seq, true,
           app.report_message_media(p_target_id);
  end if;

  perform app.audit('report.created', 'report', v_id);
  perform app.idempotency_complete(v_route, p_key, pg_catalog.jsonb_build_object(
    'report_id', v_id, 'duplicate', false, 'other_id', v_other, 'target_type', p_target_type));
  return query select v_id, 'received'::text, true, false,
    app.report_can_block(v_member, v_other) and v_type in ('conversation', 'message', 'user');
end;
$$;
comment on function app.create_report(text, uuid, text, text, uuid) is
  'Task 7.2, API073, FR43, FR45, BR17, RL10, DEC43, DEC60, DEC110: one report by the session member about a target they see.';
revoke all on function app.create_report(text, uuid, text, text, uuid) from public;
grant execute on function app.create_report(text, uuid, text, text, uuid) to souq_web;

-- 3a. Section 6.3: the status as the reporter sees it, and the outcome of a closed report.
create function app.reporter_status(p_status public.report_status)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_status::text when 'actioned' then 'closed' when 'dismissed' then 'closed'
                             else p_status::text end
$$;
revoke all on function app.reporter_status(public.report_status) from public;

create function app.reporter_outcome(p_status public.report_status)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_status::text when 'actioned' then 'action_taken'
                             when 'dismissed' then 'no_violation' end
$$;
revoke all on function app.reporter_outcome(public.report_status) from public;

-- 3b. API074: the session member's reports, newest first, optionally one reporter status, after
-- the cursor (created_at as text, id). Another member's reports never appear (TC76).
create function app.my_reports(
  p_status text,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  report_id uuid,
  target_type text,
  target_label text,
  reason text,
  status text,
  outcome text,
  created_at timestamptz,
  closed_at timestamptz,
  created_key text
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
  if p_status is not null and p_status not in ('received', 'in_review', 'closed') then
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
  select r.id, r.target_type::text, r.target_label, r.reason::text,
         app.reporter_status(r.status), app.reporter_outcome(r.status), r.created_at,
         r.closed_at, r.created_at::text
    from public.report r
   where r.reporter_id = v_member
     and (p_status is null or app.reporter_status(r.status) = p_status)
     and (p_after_id is null or (r.created_at, r.id) < (v_after, p_after_id))
   order by r.created_at desc, r.id desc
   limit p_limit;
end;
$$;
comment on function app.my_reports(text, text, uuid, integer) is
  'Task 7.2, API074, FR45, TC76: the session member''s own reports in the reporter''s words.';
revoke all on function app.my_reports(text, text, uuid, integer) from public;
grant execute on function app.my_reports(text, text, uuid, integer) to souq_web;

-- 3c. API075: one report of the session member, or no row (another member's or an unknown id).
create function app.my_report(p_id uuid)
returns table (
  report_id uuid,
  target_type text,
  target_label text,
  reason text,
  status text,
  outcome text,
  created_at timestamptz,
  closed_at timestamptz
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
  select r.id, r.target_type::text, r.target_label, r.reason::text,
         app.reporter_status(r.status), app.reporter_outcome(r.status), r.created_at, r.closed_at
    from public.report r
   where r.id = p_id and r.reporter_id = v_member;
end;
$$;
comment on function app.my_report(uuid) is
  'Task 7.2, API075, TC76: one of the session member''s reports, else no row.';
revoke all on function app.my_report(uuid) from public;
grant execute on function app.my_report(uuid) to souq_web;

-- 4. API041 report_id (SEC09, DEC110 t): the private w1200 key of an image in the report's
-- evidence, for staff in a live admin session (app.staff_actor keeps it alive); anything else
-- is no row (the server answers NOT_FOUND). Each access is audited without content.
create function app.report_media_access(p_media uuid, p_report uuid)
returns table (object_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  perform app.staff_actor(false);
  if p_media is null or p_report is null or not exists (
    select 1 from public.report_evidence e
     where e.report_id = p_report and e.media_ids @> array[p_media]
  ) then
    return;
  end if;
  select d.object_key into v_key
    from public.media_asset a
    join public.media_derivative d
      on d.media_id = a.id and d.variant = 'w1200' and d.visibility = 'private'
   where a.id = p_media and a.status <> 'deleted' and d.deleted_at is null;
  if v_key is null then
    return;
  end if;
  perform app.audit('report.evidence_viewed', 'report', p_report);
  return query select v_key;
end;
$$;
comment on function app.report_media_access(uuid, uuid) is
  'Task 7.2, API041, SEC09, DEC110 t: the private w1200 key of an evidence image, for staff, audited.';
revoke all on function app.report_media_access(uuid, uuid) from public;
grant execute on function app.report_media_access(uuid, uuid) to souq_web;

-- 5. DEC110 k: for each given deal of the session member, the id of the other party's review
-- once shown and not hidden by moderation (the deal page's «أبلغ»). A deal of others gives no row.
create function app.deal_received_review_ids(p_deals uuid[])
returns table (deal_id uuid, review_id uuid)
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
  select d.id, r.id
    from public.deal d
    join public.review r on r.deal_id = d.id and r.subject_id = v_member
   where d.id = any(p_deals)
     and (d.seller_id = v_member or d.buyer_id = v_member)
     and app.review_public(r.id, v_now);
end;
$$;
comment on function app.deal_received_review_ids(uuid[]) is
  'Task 7.2, DEC110 k: the id of the other party''s shown review of the member''s deals.';
revoke all on function app.deal_received_review_ids(uuid[]) from public;
grant execute on function app.deal_received_review_ids(uuid[]) to souq_web;

-- 6. RET05, DEC110 e: whether an image is held by a report's evidence (open, or closed less than
-- 365 days ago). Internal.
create function app.media_held_by_report(p_media uuid, p_now timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.report_evidence e
      join public.report r on r.id = e.report_id
     where e.media_ids @> array[p_media]
       and (r.closed_at is null or r.closed_at > p_now - interval '365 days')
  )
$$;
revoke all on function app.media_held_by_report(uuid, timestamptz) from public;

-- media.cleanup, step 1, as in task 4.1, except that an expired image held by a report's
-- evidence is not deleted until the hold ends (RET05).
create or replace function app.media_cleanup_claim(p_limit integer)
returns table (media_id uuid, object_name text, raw_due boolean, purge_due boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := app.app_now();
  v_raw_before timestamptz := app.app_now() - interval '2 hours 5 minutes';
  v_limit integer := pg_catalog.int4larger(pg_catalog.int4smaller(coalesce(p_limit, 100), 500), 1);
begin
  update public.media_asset a
     set status = 'deleted', version = a.version + 1, updated_at = v_now
   where a.id in (
     select p.id from public.media_asset p
      where p.status = 'pending' and p.upload_expires_at < v_now
      order by p.upload_expires_at
      limit v_limit
   );
  update public.media_asset a
     set status = 'deleted', version = a.version + 1, updated_at = v_now
   where a.id in (
     select x.id from public.media_asset x
      where x.status <> 'deleted' and x.expires_at is not null and x.expires_at < v_now
        and not app.media_held_by_report(x.id, v_now)
      order by x.expires_at
      limit v_limit
   );

  return query
  select a.id,
         a.quarantine_key,
         (a.raw_removed_at is null
           and a.created_at <= v_raw_before
           and a.status not in ('uploaded', 'processing')),
         (a.status = 'deleted' and a.purged_at is null)
    from public.media_asset a
   where (a.raw_removed_at is null
           and a.created_at <= v_raw_before
           and a.status not in ('uploaded', 'processing'))
      or (a.status = 'deleted' and a.purged_at is null)
   order by a.created_at
   limit v_limit;
end;
$$;
comment on function app.media_cleanup_claim(integer) is
  'Task 4.1, RET01, DEC83, RET05 (task 7.2): deletes expired images not held by a report and returns the files media.cleanup removes.';
