-- Task 5.3 (plan/task-5.3.md, DEC21, DEC91): private chat images.
--  1. public.message_attachment: the ordered images (1 to 3) of an image message, one message per
--     image, and the checks that bind an image to its message: the sender's own chat image of the
--     same conversation (TC41 context substitution, TC75).
--  2. app.authorize_upload() (API037): chat takes its conversation as context_id.
--  3. app.send_message() (API055) with p_media_ids: an image message, body optional (DEC91 a).
--  4. app.conversation_attachments() (API054 and the page): the attachments of messages and the
--     private w600 key the server signs for 60 seconds (DEC91 b).
--  5. app.chat_media_access() (API041): the private w1200 key of one chat image for a party.
--  6. app.conversation_rows() and app.my_conversations() (API052): last_message_image_count, the
--     inbox preview of an image message without text (DEC91 d).
-- Privacy (DEC21, BR26, DEC91): a chat image is never copied to media-public (no job reads the
-- chat purpose), only the two parties reach it, a third party and a guest get the same answer as
-- for an unknown id, and no staff read exists (report evidence comes with task 7.2). No image id,
-- key or link is logged, notified, emailed or audited.
-- Retention (DEC91 f): an attached chat image has expires_at null, so media.cleanup keeps it; it
-- stays with its conversation until RET04 (task 8.1), also after an account deletion (RET06).

-- 1a. The images of a message (DEC21: at most three), in order. RLS on and no grant, as message
-- (DEC77); Realtime policies come with task 5.4.
create table public.message_attachment (
  message_id uuid not null references public.message (id),
  media_id uuid not null references public.media_asset (id),
  position smallint not null,
  created_at timestamptz not null default app.app_now(),
  constraint message_attachment_pkey primary key (message_id, position),
  -- TC75: an image is attached to one message only, never sent twice.
  constraint message_attachment_media_once unique (media_id),
  constraint message_attachment_position check (position between 1 and 3)
);
alter table public.message_attachment enable row level security;
comment on table public.message_attachment is
  'Task 5.3, DEC21, DEC91: the ordered images of an image message (RLS on, no grant, DEC77).';

-- An attachment never changes either (the purge of task 8.1 will have its own function).
create trigger message_attachment_immutable
  before update on public.message_attachment
  for each row execute function app.message_immutable();

-- 1b. The binding (TC41, TC75): the message is an image message, and the image is a chat image of
-- its sender for its conversation. Reads tables, so security definer with no grant.
create function app.message_attachment_binding()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
      from public.message m
      join public.media_asset a on a.id = new.media_id
     where m.id = new.message_id
       and m.type = 'image'
       and a.purpose = 'chat'
       and a.owner_id = m.sender_id
       and a.context_id = m.conversation_id
  ) then
    raise exception using
      errcode = '23514',
      message = 'an attachment is a chat image of the sender for the same conversation',
      constraint = 'message_attachment_binding';
  end if;
  return new;
end;
$$;
comment on function app.message_attachment_binding() is
  'Task 5.3, TC41, TC75: an attachment is the sender''s chat image of the same conversation.';
create trigger message_attachment_binding
  before insert on public.message_attachment
  for each row execute function app.message_attachment_binding();

-- 1c. DEC91 a: an image message has at least one image when the transaction commits. Deferred,
-- because the message row comes before its images (as listing_images_required, task 4.2).
create function app.message_images_required()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.type = 'image'
    and not exists (select 1 from public.message_attachment t where t.message_id = new.id) then
    raise exception using
      errcode = '23514',
      message = 'an image message needs at least one image',
      constraint = 'message_images_required';
  end if;
  return null;
end;
$$;
comment on function app.message_images_required() is
  'Task 5.3, DEC91: deferred check that an image message has at least one image.';
create constraint trigger message_images_required
  after insert on public.message
  deferrable initially deferred
  for each row execute function app.message_images_required();

-- 2. API037 (FR17, FR61, FR69, SEC08, RL09, TC66) as in task 4.1, with the chat purpose: its
-- context_id is a conversation the member is a party of (else context_id not_found, the same for
-- a third party and an unknown id), whose other party is not hidden (FORBIDDEN, as API055,
-- DEC90). The other purposes take no context_id, as before.
create or replace function app.authorize_upload(
  p_purpose public.media_purpose,
  p_bytes integer,
  p_mime text,
  p_width integer,
  p_height integer,
  p_context_id uuid
)
returns table (media_id uuid, object_name text, deadline timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_key_hash bytea;
  v_id uuid;
  v_object text := pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
  v_other uuid;
begin
  if p_purpose is null then
    perform app.raise_api_error('VALIDATION_FAILED', 'purpose', 'required');
  end if;
  if p_purpose = 'chat' then
    select case when c.buyer_id = v_member then c.seller_id else c.buyer_id end
      into v_other
      from public.conversation c
     where c.id = p_context_id
       and rls.is_conversation_participant(c.id);
    if v_other is null then
      perform app.raise_api_error('VALIDATION_FAILED', 'context_id', 'not_found');
    end if;
    if not app.public_profile_visible(v_other) then
      perform app.raise_api_error('FORBIDDEN');
    end if;
    -- BR30/DEC12: task 5.7 refuses a blocked pair here too.
  elsif p_context_id is not null then
    perform app.raise_api_error('VALIDATION_FAILED', 'context_id', 'not_allowed');
  end if;
  if p_mime is null or p_mime not in ('image/jpeg', 'image/png', 'image/webp') then
    perform app.raise_api_error('VALIDATION_FAILED', 'mime', 'invalid_value');
  end if;
  if p_bytes is null or p_bytes < 1 then
    perform app.raise_api_error('VALIDATION_FAILED', 'bytes', 'too_small');
  end if;
  if p_bytes > 5242880 then
    perform app.raise_api_error('VALIDATION_FAILED', 'bytes', 'too_big');
  end if;
  if p_width is null or p_width < 1 then
    perform app.raise_api_error('VALIDATION_FAILED', 'width', 'too_small');
  end if;
  if p_height is null or p_height < 1 then
    perform app.raise_api_error('VALIDATION_FAILED', 'height', 'too_small');
  end if;
  if p_width::bigint * p_height > 24000000 then
    perform app.raise_api_error('VALIDATION_FAILED', 'width', 'too_many_pixels');
  end if;

  v_key_hash := pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8'));
  perform app.rate_limit_take('RL09:hour', v_key_hash, 60, '1 hour');
  perform app.rate_limit_take_amount('RL09:bytes', v_key_hash, p_bytes, 209715200, '1 day');

  insert into public.media_asset
    (owner_id, purpose, context_id, quarantine_key, bytes, mime, width, height,
     upload_expires_at, expires_at)
  values
    (v_member, p_purpose, case when p_purpose = 'chat' then p_context_id end, v_object, p_bytes,
     p_mime, p_width, p_height, v_now + interval '5 minutes', v_now + interval '24 hours')
  returning id into v_id;

  return query select v_id, v_object, v_now + interval '5 minutes';
end;
$$;
comment on function app.authorize_upload(public.media_purpose, integer, text, integer, integer, uuid) is
  'Task 4.1 and 5.3, API037, SEC08, RL09, DEC21: a pending upload with its quarantine path and five-minute deadline.';

-- 3. API055 (FR31, FR41, FR69, BR32, DEC13, DEC14, DEC21, DEC89, DEC90, DEC91, RL07, TC13, TC40,
-- TC41, TC75), as in task 5.2 with the images. The order:
--  1. app.assert_active_member(), then the input: at most three distinct images; with images the
--     text is optional (an empty or blank text is none), without them it is required (DEC91 a).
--     Then the conversation of a party (else NOT_FOUND, TC12).
--  2. A retry (DEC90) returns the saved message when the text and the images in their order are
--     the same; anything else under the same client_message_id is IDEMPOTENCY_CONFLICT.
--  3. to 6. Chapter 07's locks, the hidden other party (FORBIDDEN), BR30's place for task 5.7 and
--     RL07, as in task 5.2: a message with three images is one message.
--  7. The images, locked in id order: unknown, another member's, another purpose, another
--     conversation, attached, rejected, deleted or expired is MEDIA_INVALID; not processed yet is
--     MEDIA_NOT_READY. The field is media_ids.<index>, 0-based (as app.publish_listing).
--  8. The message (type image with images), its attachments in order and expires_at null on each
--     image, so media.cleanup keeps them (RET01 ends; RET04 applies, task 8.1).
--  9. DEC90's notification, as in task 5.2 (fixed text: nothing of the images).
drop function app.send_message(uuid, uuid, text);
create function app.send_message(
  p_conversation uuid,
  p_client_message_id uuid,
  p_body text,
  p_media_ids uuid[]
)
returns table (message_id uuid, message_seq bigint, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_media uuid[] := coalesce(p_media_ids, '{}'::uuid[]);
  v_count integer;
  v_body text;
  v_buyer uuid;
  v_seller uuid;
  v_other uuid;
  v_id uuid;
  v_seq bigint;
  v_saved_body text;
  v_saved_media uuid[];
  v_read bigint;
  v_row record;
  v_now timestamptz := app.app_now();
begin
  if p_conversation is null or p_client_message_id is null then
    perform app.raise_api_error('BAD_REQUEST');
  end if;
  v_count := pg_catalog.cardinality(v_media);
  if v_count > 3 then
    perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'too_big');
  end if;
  if pg_catalog.array_position(v_media, null) is not null then
    perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'invalid_format');
  end if;
  if (select pg_catalog.count(distinct x) from pg_catalog.unnest(v_media) x) <> v_count then
    perform app.raise_api_error('VALIDATION_FAILED', 'media_ids', 'duplicate');
  end if;
  if v_count > 0 and app.normalize_text(coalesce(p_body, '')) = '' then
    v_body := null;
  else
    v_body := app.message_body(p_body);
  end if;

  select c.buyer_id, c.seller_id into v_buyer, v_seller
    from public.conversation c
   where c.id = p_conversation
     and rls.is_conversation_participant(c.id);
  if v_buyer is null then
    perform app.raise_api_error('NOT_FOUND');
  end if;

  -- 2. DEC90: the retry, checked again under the lock below.
  for v_pass in 1 .. 2 loop
    select m.id, m.message_seq, m.body,
           coalesce((select pg_catalog.array_agg(t.media_id order by t.position)
                       from public.message_attachment t
                      where t.message_id = m.id), '{}'::uuid[])
      into v_id, v_seq, v_saved_body, v_saved_media
      from public.message m
     where m.conversation_id = p_conversation
       and m.sender_id = v_member
       and m.client_message_id = p_client_message_id;
    if v_id is not null then
      if v_saved_body is distinct from v_body or v_saved_media <> v_media then
        perform app.raise_api_error('IDEMPOTENCY_CONFLICT');
      end if;
      return query select v_id, v_seq, false;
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
    perform 1 from public.conversation c where c.id = p_conversation for update;
  end loop;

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

  -- 7. The images (DEC21, TC41, TC75).
  perform 1 from public.media_asset a where a.id = any (v_media) order by a.id for update;
  for v_index in 1 .. v_count loop
    select a.owner_id, a.purpose, a.context_id, a.status, a.expires_at,
           exists (select 1 from public.message_attachment t where t.media_id = a.id) as attached
      into v_row
      from public.media_asset a
     where a.id = v_media[v_index];
    if not found
      or v_row.owner_id <> v_member
      or v_row.purpose <> 'chat'
      or v_row.context_id is distinct from p_conversation
      or v_row.attached
      or v_row.expires_at is null
      or v_row.status in ('rejected', 'deleted')
      or v_row.expires_at <= v_now then
      perform app.raise_api_error('MEDIA_INVALID', 'media_ids.' || (v_index - 1), 'invalid');
    elsif v_row.status <> 'ready' then
      perform app.raise_api_error('MEDIA_NOT_READY', 'media_ids.' || (v_index - 1), 'not_ready');
    end if;
  end loop;

  -- 8. DEC13: the next number, under the conversation's lock; then the message and its images.
  update public.conversation c
     set last_seq = c.last_seq + 1,
         last_activity_at = v_now,
         version = c.version + 1
   where c.id = p_conversation
  returning c.last_seq into v_seq;

  insert into public.message (conversation_id, message_seq, sender_id, type, body,
                              client_message_id, created_at)
  values (p_conversation, v_seq, v_member,
          case when v_count > 0 then 'image' else 'text' end::public.message_type,
          v_body, p_client_message_id, v_now)
  returning id into v_id;

  if v_count > 0 then
    insert into public.message_attachment (message_id, media_id, position, created_at)
    select v_id, m.media_id, m.ordinality::smallint, v_now
      from pg_catalog.unnest(v_media) with ordinality m(media_id, ordinality);
    update public.media_asset a
       set expires_at = null,
           version = a.version + 1,
           updated_at = v_now
     where a.id = any (v_media);
  end if;

  -- 9. DEC90.
  select m.last_read_seq into v_read
    from public.conversation_member m
   where m.conversation_id = p_conversation and m.user_id = v_other;
  perform app.notify(v_other, 'message.new', 'conversation', p_conversation,
    'message.new:' || p_conversation::text || ':' || coalesce(v_read, 0)::text);

  return query select v_id, v_seq, true;
end;
$$;
comment on function app.send_message(uuid, uuid, text, uuid[]) is
  'Task 5.2 and 5.3, API055, FR31, FR69, DEC14, DEC90, DEC91, RL07: saves a text or image message once, or returns the saved one.';
grant execute on function app.send_message(uuid, uuid, text, uuid[]) to souq_web;

-- 4. API054 and /messages/{id} (FR69, BR26, DEC91 b, TC12, TC41): the attachments of the given
-- messages of a conversation, for one of its parties only (no row for anyone else), with the
-- private w600 key the server signs for 60 seconds. preview_key is null when the image is gone
-- (deleted, or its file missing): the page shows «الصورة غير متاحة».
create function app.conversation_attachments(p_conversation uuid, p_message_ids uuid[])
returns table (message_id uuid, attachment_position smallint, media_id uuid, preview_key text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  if v_member is null
    or p_conversation is null
    or not rls.is_conversation_participant(p_conversation) then
    return;
  end if;
  return query
  select t.message_id, t.position, t.media_id,
         case when a.status <> 'deleted' then
           (select d.object_key
              from public.media_derivative d
             where d.media_id = a.id
               and d.variant = 'w600'
               and d.visibility = 'private'
               and d.deleted_at is null)
         end
    from public.message_attachment t
    join public.message m on m.id = t.message_id
    join public.media_asset a on a.id = t.media_id
   where m.conversation_id = p_conversation
     and t.message_id = any (coalesce(p_message_ids, '{}'::uuid[]))
   order by t.message_id, t.position;
end;
$$;
comment on function app.conversation_attachments(uuid, uuid[]) is
  'Task 5.3, API054, FR69, DEC91: the images of a conversation''s messages, for its parties only.';
grant execute on function app.conversation_attachments(uuid, uuid[]) to souq_web;

-- 5. API041 (FR69, BR26, DEC21, DEC91, TC41): the private w1200 key of a chat image for a party of
-- the conversation given, when the image is attached to a message of that same conversation (no
-- context substitution) and not deleted. Anything else: no row (the route answers NOT_FOUND).
-- The card (DEC55) and evidence (DEC43) keys come with tasks 7.6 and 7.2.
create function app.chat_media_access(p_media uuid, p_conversation uuid)
returns table (object_key text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  if v_member is null
    or p_conversation is null
    or not rls.is_conversation_participant(p_conversation) then
    return;
  end if;
  return query
  select d.object_key
    from public.message_attachment t
    join public.message m on m.id = t.message_id
    join public.media_asset a on a.id = t.media_id
    join public.media_derivative d
      on d.media_id = a.id and d.variant = 'w1200' and d.visibility = 'private'
   where t.media_id = p_media
     and m.conversation_id = p_conversation
     and a.purpose = 'chat'
     and a.status <> 'deleted'
     and d.deleted_at is null;
end;
$$;
comment on function app.chat_media_access(uuid, uuid) is
  'Task 5.3, API041, FR69, BR26, TC41: the private w1200 key of a chat image, for a party only.';
grant execute on function app.chat_media_access(uuid, uuid) to souq_web;

-- 6a. The columns of API052 and API053, as in task 5.2, with DEC91 d's last_message_image_count
-- (0 to 3): the UI writes «صورة», «صورتان» or «3 صور» for an image message without text. Internal,
-- no grant. The return type changes, so it is dropped and created again; app.conversation_detail
-- (plpgsql) keeps its named columns.
drop function app.my_conversations(text, text, uuid, integer);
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
  last_message_image_count integer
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
                    where t.message_id = lm.id), 0)
    from public.conversation c
    join public.conversation_member m on m.conversation_id = c.id and m.user_id = p_member
    join public.profile o
      on o.id = case when c.buyer_id = p_member then c.seller_id else c.buyer_id end
    left join public.college g on g.id = o.college_id
    left join public.listing l on l.id = c.listing_id
    left join public.wanted_request w on w.id = c.wanted_id
    left join lateral (
      select x.id, x.body, x.sender_id
        from public.message x
       where x.conversation_id = c.id
       order by x.message_seq desc
       limit 1
    ) lm on true
    cross join lateral (select app.public_profile_visible(o.id) as visible) v
   where c.id = any (p_ids)
$$;
comment on function app.conversation_rows(uuid, uuid[]) is
  'Task 5.2 and 5.3, DEC11, DEC89, DEC90, DEC91, BR31: the summary columns of the member''s conversations.';

-- 6b. API052 (FR30, DEC89, DEC90, DEC91) as in task 5.2, with last_message_image_count.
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
  last_message_image_count integer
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
         r.last_message_mine, r.last_message_image_count
    from app.conversation_rows(v_member, coalesce(v_ids, '{}'::uuid[])) r
   order by r.last_activity_at desc, r.conversation_id desc;
end;
$$;
comment on function app.my_conversations(text, text, uuid, integer) is
  'Task 5.2 and 5.3, API052, FR30, DEC89, DEC90, DEC91: the session member''s inbox, latest activity first.';
grant execute on function app.my_conversations(text, text, uuid, integer) to souq_web;
