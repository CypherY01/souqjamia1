-- Task m2, owner review 2 (DEC104): API052 takes an optional other_id, the session member's
-- conversations with that one member only, with the same order, pages and visibility (DEC89).
-- An id the member shares no conversation with returns no row, never an error. The function is
-- the one of 20261202090100_meetups.sql with p_other added (default null, so a call without it
-- reads the whole inbox as before).

drop function app.my_conversations(text, text, uuid, integer);

create function app.my_conversations(
  p_q text,
  p_after_key text,
  p_after_id uuid,
  p_limit integer,
  p_other uuid default null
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
  last_message_image_count integer,
  last_message_offer_amount integer,
  last_message_type text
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
         -- DEC104: the conversations with one member only.
         and (p_other is null or o.id = p_other)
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
         r.last_message_mine, r.last_message_image_count, r.last_message_offer_amount,
         r.last_message_type
    from app.conversation_rows(v_member, coalesce(v_ids, '{}'::uuid[])) r
   order by r.last_activity_at desc, r.conversation_id desc;
end;
$$;
comment on function app.my_conversations(text, text, uuid, integer, uuid) is
  'Task 5.2 to 5.6, m2, API052, FR30, DEC89 to DEC94, DEC104: the session member''s inbox, latest activity first, optionally with one other member only.';
grant execute on function app.my_conversations(text, text, uuid, integer, uuid) to souq_web;
