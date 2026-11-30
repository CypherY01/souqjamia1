-- Task 5.2 (plan/task-5.2.md): messages and the read cursor. FR31, FR41, FR64, BR31, BR32, DEC13,
-- DEC14, DEC89, DEC90, RL07, API054, API055, API056, TC12, TC13, TC39, TC40.
--  1. public.message (chapter 08 Message): RLS on, no grant and no policy (DEC77; task 5.4 adds
--     what Realtime needs). One sequence number per conversation, one logical message per sender
--     and client_message_id (DEC14, DEC90), as constraints. A message never changes.
--  2. The event message.new: in-app only (SEC11, DEC90).
--  3. API055: app.send_message(). API056: app.mark_conversation_read().
--  4. Reads for souq_web: app.conversation_messages() (API054), and new versions of
--     app.conversation_rows() and app.my_conversations() (the unread counts of BR31 and the
--     preview of DEC90) and of app.my_conversation_counts().
-- Privacy (plan/task-5.2.md): only the two parties read a message. Its text never reaches email,
-- a notification, the logs or the audit log: nothing here is audited, the notification has fixed
-- text, and no error carries the text. Task 5.3 adds images, task 5.4 Realtime.
-- RET04 and RET06: nothing cascades; the purge (365 days after the last message) is task 8.x.

-- 1a. One message or, from tasks 5.5 and 5.6, one structured card. Text is stored normalized
-- (NFC, outer trim, CR LF as LF, like a listing's description) and 1-2000 code points (chapter
-- 08). sender_id is null for a system message only, and every member message has its
-- client_message_id (DEC14): clients cannot write system messages.
create table public.message (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversation (id),
  message_seq bigint not null,
  sender_id uuid references public.profile (id),
  type public.message_type not null,
  body text,
  client_message_id uuid,
  created_at timestamptz not null default app.app_now(),
  constraint message_seq_positive check (message_seq >= 1),
  constraint message_system_sender check ((type = 'system') = (sender_id is null)),
  constraint message_client_id check ((sender_id is null) = (client_message_id is null)),
  constraint message_text_body check (type <> 'text' or body is not null),
  constraint message_body_rules check (
    body is null or (
      body = app.normalize_text(body)
      and pg_catalog.strpos(body, E'\r') = 0
      and pg_catalog.char_length(body) between 1 and 2000
      and body !~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!'
    )
  ),
  -- DEC13, BR31: the order of a conversation is its sequence, never the id.
  constraint message_conversation_seq unique (conversation_id, message_seq),
  -- DEC14, DEC90: one logical message per sender and client_message_id (TC13).
  constraint message_client_message unique (conversation_id, sender_id, client_message_id)
);
alter table public.message enable row level security;
comment on table public.message is
  'Task 5.2, DEC13, DEC14: one message of a conversation, ordered by message_seq (RLS on, no grant, DEC77).';

-- 1b. A message never changes (the purge of task 8.x will have its own function). Reads no table.
create function app.message_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '23514',
    message = 'a message never changes (task 5.2)',
    detail = old.id::text;
end;
$$;
create trigger message_immutable
  before update on public.message
  for each row execute function app.message_immutable();

-- 2. SEC11, DEC90: a new message is notified in-app only, never by email.
insert into app.notification_event (event_type, email) values ('message.new', 'none');

-- Internal: the text of a message as stored (CR LF and CR as LF, NFC, outer trim), or the field
-- error of API055 (VALIDATION_FAILED on body). The server checks the same first
-- (parseMessageBody in @souq/domain).
create function app.message_body(p_body text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_body text;
begin
  v_body := app.normalize_text(
    pg_catalog.replace(pg_catalog.replace(coalesce(p_body, ''), E'\r\n', E'\n'), E'\r', E'\n'));
  if v_body = '' then
    perform app.raise_api_error('VALIDATION_FAILED', 'body', 'required');
  end if;
  if v_body ~ U&'[!0001-!0008!000B-!001F!007F-!009F!202A-!202E!2066-!2069]' uescape '!' then
    perform app.raise_api_error('VALIDATION_FAILED', 'body', 'invalid_format');
  end if;
  if pg_catalog.char_length(v_body) > 2000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'body', 'too_big');
  end if;
  return v_body;
end;
$$;
comment on function app.message_body(text) is
  'Task 5.2: the stored form of a message''s text, or its VALIDATION_FAILED field error.';

-- 3a. API055 (FR31, FR41, BR32, DEC13, DEC14, DEC89, DEC90, RL07, TC13, TC40). Returns the message
-- and whether it is new (201) or a retry (200). Order:
--  1. app.assert_active_member() (a suspended, banned or deleting sender is refused first), then
--     the text (VALIDATION_FAILED), then the conversation of a party (else NOT_FOUND, TC12).
--  2. A retry (the same sender and client_message_id, DEC90) returns the saved message at once:
--     nothing counted, nothing notified. Another text under the same id is IDEMPOTENCY_CONFLICT.
--  3. Chapter 07's lock order: both account rows FOR SHARE in id order, the pair lock, then the
--     conversation FOR UPDATE (it allocates message_seq). The context is not locked: its state
--     never refuses a message (DEC11). The retry is checked again under the lock.
--  4. The other party hidden now (suspended, banned, awaiting deletion, deleted) is FORBIDDEN
--     (DEC90; the UI shows party_unavailable, DEC89).
--  5. BR30/DEC12: task 5.7 checks the block here, under the pair lock.
--  6. RL07 success quotas (DEC70): 30 a minute and 2000 a day per member, 10 a minute per
--     conversation for both parties together.
--  7. last_seq + 1, last_activity_at and the row, in one transaction: a failure leaves no gap.
--  8. DEC90: one in-app message.new for the recipient until they read (the key carries their
--     cursor, so the next one comes after they read).
create function app.send_message(p_conversation uuid, p_client_message_id uuid, p_body text)
returns table (message_id uuid, message_seq bigint, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_body text;
  v_buyer uuid;
  v_seller uuid;
  v_other uuid;
  v_id uuid;
  v_seq bigint;
  v_saved_body text;
  v_read bigint;
  v_now timestamptz := app.app_now();
begin
  if p_conversation is null or p_client_message_id is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  v_body := app.message_body(p_body);

  select c.buyer_id, c.seller_id into v_buyer, v_seller
    from public.conversation c
   where c.id = p_conversation
     and rls.is_conversation_participant(c.id);
  if v_buyer is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;

  -- 2. DEC90: the retry.
  select m.id, m.message_seq, m.body into v_id, v_seq, v_saved_body
    from public.message m
   where m.conversation_id = p_conversation
     and m.sender_id = v_member
     and m.client_message_id = p_client_message_id;
  if v_id is not null then
    if v_saved_body is distinct from v_body then
      perform app.raise_api_error('IDEMPOTENCY_CONFLICT');
    end if;
    return query select v_id, v_seq, false;
    return;
  end if;

  -- 3. Chapter 07.
  perform 1
     from public.account_control a
    where a.user_id in (v_buyer, v_seller)
    order by a.user_id
      for share;
  perform app.lock_pair(v_buyer, v_seller);
  perform 1 from public.conversation c where c.id = p_conversation for update;

  select m.id, m.message_seq, m.body into v_id, v_seq, v_saved_body
    from public.message m
   where m.conversation_id = p_conversation
     and m.sender_id = v_member
     and m.client_message_id = p_client_message_id;
  if v_id is not null then
    if v_saved_body is distinct from v_body then
      perform app.raise_api_error('IDEMPOTENCY_CONFLICT');
    end if;
    return query select v_id, v_seq, false;
    return;
  end if;

  -- 4. DEC89, DEC90.
  v_other := case when v_buyer = v_member then v_seller else v_buyer end;
  if not app.public_profile_visible(v_other) then
    perform app.raise_api_error('FORBIDDEN');
  end if;

  -- 5. BR30/DEC12: task 5.7 checks the block here, under the pair lock.

  -- 6. RL07.
  perform app.rate_limit_take('RL07:member_minute',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 30, '1 minute');
  perform app.rate_limit_take('RL07:member_day',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 2000, '1 day');
  perform app.rate_limit_take('RL07:conversation_minute',
    pg_catalog.sha256(pg_catalog.convert_to(p_conversation::text, 'UTF8')), 10, '1 minute');

  -- 7. DEC13: the next number, under the conversation's lock.
  update public.conversation c
     set last_seq = c.last_seq + 1,
         last_activity_at = v_now,
         version = c.version + 1
   where c.id = p_conversation
  returning c.last_seq into v_seq;

  insert into public.message (conversation_id, message_seq, sender_id, type, body,
                              client_message_id, created_at)
  values (p_conversation, v_seq, v_member, 'text', v_body, p_client_message_id, v_now)
  returning id into v_id;

  -- 8. DEC90.
  select m.last_read_seq into v_read
    from public.conversation_member m
   where m.conversation_id = p_conversation and m.user_id = v_other;
  perform app.notify(v_other, 'message.new', 'conversation', p_conversation,
    'message.new:' || p_conversation::text || ':' || coalesce(v_read, 0)::text);

  return query select v_id, v_seq, true;
end;
$$;
comment on function app.send_message(uuid, uuid, text) is
  'Task 5.2, API055, FR31, DEC14, DEC90, RL07: saves a text message once, or returns the saved one.';
grant execute on function app.send_message(uuid, uuid, text) to souq_web;

-- 3b. API056 (FR64, BR31, DEC13, TC39): the reader's cursor becomes the greater of the old one and
-- through_seq, or last_seq with mark_all. A through_seq beyond the committed last message is
-- VALIDATION_FAILED; a conversation the caller is not a party of NOT_FOUND. A cursor at last_seq
-- also marks the conversation's message.new notifications read. Returns the cursor after.
create function app.mark_conversation_read(
  p_conversation uuid,
  p_through_seq bigint,
  p_mark_all boolean
)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_last bigint;
  v_target bigint;
  v_cursor bigint;
begin
  if p_conversation is null
    or (coalesce(p_mark_all, false) = (p_through_seq is not null))
    or p_through_seq < 0 then
    perform app.raise_api_error('BAD_REQUEST');
  end if;

  select c.last_seq into v_last
    from public.conversation c
   where c.id = p_conversation
     and rls.is_conversation_participant(c.id);
  if v_last is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  if p_through_seq > v_last then
    perform app.raise_api_error('VALIDATION_FAILED', 'through_seq', 'too_big');
  end if;
  v_target := coalesce(p_through_seq, v_last);

  update public.conversation_member m
     set last_read_seq = greatest(m.last_read_seq, v_target)
   where m.conversation_id = p_conversation and m.user_id = v_member
  returning m.last_read_seq into v_cursor;

  if v_cursor >= v_last then
    update public.notification n
       set read_at = app.app_now()
     where n.recipient_id = v_member
       and n.event_type = 'message.new'
       and n.context_type = 'conversation'
       and n.context_id = p_conversation
       and n.read_at is null;
  end if;
  return v_cursor;
end;
$$;
comment on function app.mark_conversation_read(uuid, bigint, boolean) is
  'Task 5.2, API056, FR64, BR31: the monotonic read cursor of the session member.';
grant execute on function app.mark_conversation_read(uuid, bigint, boolean) to souq_web;

-- 4a. API054 (FR31, FR64, BR31, TC12, TC39): a page of a conversation's messages for one of its
-- parties, no row for anyone else (the server reads app.conversation_detail first for the 404).
-- after_seq: the next ones, oldest first; before_seq or neither: the previous or latest ones,
-- newest first (the server shows them oldest first). At most 51 rows (a page and one more).
-- client_message_id only for the reader's own messages.
create function app.conversation_messages(
  p_conversation uuid,
  p_after_seq bigint,
  p_before_seq bigint,
  p_limit integer
)
returns table (
  message_id uuid,
  message_seq bigint,
  sender_id uuid,
  type text,
  body text,
  client_message_id uuid,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  if p_limit is null or p_limit < 1 or p_limit > 51 then
    perform app.raise_api_error('BAD_REQUEST', 'limit', 'out_of_range');
  end if;
  if p_after_seq is not null and p_before_seq is not null then
    perform app.raise_api_error('BAD_REQUEST', 'before_seq', 'one_of');
  end if;
  if p_conversation is null or not rls.is_conversation_participant(p_conversation) then
    return;
  end if;
  if p_after_seq is not null then
    return query
    select m.id, m.message_seq, m.sender_id, m.type::text, m.body,
           case when m.sender_id = v_member then m.client_message_id end, m.created_at
      from public.message m
     where m.conversation_id = p_conversation
       and m.message_seq > p_after_seq
     order by m.message_seq
     limit p_limit;
  else
    return query
    select m.id, m.message_seq, m.sender_id, m.type::text, m.body,
           case when m.sender_id = v_member then m.client_message_id end, m.created_at
      from public.message m
     where m.conversation_id = p_conversation
       and (p_before_seq is null or m.message_seq < p_before_seq)
     order by m.message_seq desc
     limit p_limit;
  end if;
end;
$$;
comment on function app.conversation_messages(uuid, bigint, bigint, integer) is
  'Task 5.2, API054, FR31, BR31: a page of a conversation''s messages for one of its parties.';
grant execute on function app.conversation_messages(uuid, bigint, bigint, integer) to souq_web;

-- 4b. The columns of API052 and API053, as in task 5.1, with BR31's unread count (incoming
-- messages after the reader's cursor, never their own nor a system message) and DEC90's preview
-- (the last message's first 80 code points on one line, and whether the reader wrote it).
-- Internal, no grant. The return type changes, so it is dropped and created again; the plpgsql
-- reads that call it are created again below or keep their columns (conversation_detail).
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
  last_message_mine boolean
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
         coalesce(lm.sender_id = p_member, false)
    from public.conversation c
    join public.conversation_member m on m.conversation_id = c.id and m.user_id = p_member
    join public.profile o
      on o.id = case when c.buyer_id = p_member then c.seller_id else c.buyer_id end
    left join public.college g on g.id = o.college_id
    left join public.listing l on l.id = c.listing_id
    left join public.wanted_request w on w.id = c.wanted_id
    left join lateral (
      select x.body, x.sender_id
        from public.message x
       where x.conversation_id = c.id
       order by x.message_seq desc
       limit 1
    ) lm on true
    cross join lateral (select app.public_profile_visible(o.id) as visible) v
   where c.id = any (p_ids)
$$;
comment on function app.conversation_rows(uuid, uuid[]) is
  'Task 5.2, DEC11, DEC89, DEC90, BR31: the summary columns of the member''s conversations.';

-- 4c. API052 (FR30, DEC89, DEC90) as in task 5.1, with the preview columns. Its return type
-- changes, so it is dropped and created again with its grant.
drop function app.my_conversations(text, text, uuid, integer);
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
  last_message_mine boolean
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
         r.last_message_mine
    from app.conversation_rows(v_member, coalesce(v_ids, '{}'::uuid[])) r
   order by r.last_activity_at desc, r.conversation_id desc;
end;
$$;
comment on function app.my_conversations(text, text, uuid, integer) is
  'Task 5.2, API052, FR30, DEC89, DEC90: the session member''s inbox, latest activity first.';
grant execute on function app.my_conversations(text, text, uuid, integer) to souq_web;

-- 4d. API052's meta (FR30, BR31): the inbox's conversations and, separately, the incoming unread
-- messages in them (never the member's own nor a system message).
create or replace function app.my_conversation_counts()
returns table (conversation_count integer, unread_incoming_total integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  return query
  select pg_catalog.count(*)::integer,
         coalesce(pg_catalog.sum(
           (select pg_catalog.count(*)
              from public.message u
             where u.conversation_id = c.id
               and u.message_seq > m.last_read_seq
               and u.type <> 'system'
               and u.sender_id is distinct from v_member)), 0)::integer
    from public.conversation c
    join public.conversation_member m on m.conversation_id = c.id and m.user_id = v_member
   where (c.buyer_id = v_member or c.seller_id = v_member)
     and rls.is_conversation_participant(c.id)
     and app.conversation_listed_for(c.listing_id, c.buyer_id, c.seller_id, c.last_seq, v_member);
end;
$$;
comment on function app.my_conversation_counts() is
  'Task 5.2, API052, FR30, BR31: the inbox''s conversation count and incoming unread total.';
