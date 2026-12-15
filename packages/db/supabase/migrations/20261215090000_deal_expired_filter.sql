-- Owner review of task 6.1, DEC107 (API067, FR66): «صفقاتي» has four filters. "expired" is a
-- deal cancelled with the reason timeout in the state of now (DEC106 g: a past-due pending one
-- included); "cancelled" is now a deal cancelled for any other reason, so no deal shows under two
-- names. The stored states do not change (DEC33). Only the filter of app.member_deal_rows
-- changes; app.my_deals and app.deal_detail call it as before.
create or replace function app.member_deal_rows(
  p_member uuid,
  p_deal uuid,
  p_status text,
  p_after_key text,
  p_after_id uuid,
  p_limit integer
)
returns table (
  deal_id uuid, conversation_id uuid, message_id uuid, seller_id uuid, buyer_id uuid,
  status text, cancel_reason text, seller_confirmed_at timestamptz,
  buyer_confirmed_at timestamptz, completed_at timestamptz, cancelled_at timestamptz,
  expires_at timestamptz, created_at timestamptz, version integer, created_key text,
  role text, context_type text, context_id uuid, title text, price_minor integer,
  is_negotiable boolean, budget_minor integer, thumbnail_media_id uuid, thumbnail_ready boolean,
  context_status text, context_available boolean, other_id uuid, other_display_name text,
  other_visible boolean, other_college_id uuid, other_college_key text,
  other_college_label_ar text, other_college_label_en text, other_joined_at timestamptz,
  other_avatar_media_id uuid
)
language plpgsql
stable
set search_path = ''
as $$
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
         r.other_college_label_en, r.other_joined_at, r.other_avatar_media_id
    from picked p
    join app.conversation_rows(
           p_member, (select pg_catalog.array_agg(distinct x.conversation_id) from picked x)) r
      on r.conversation_id = p.conversation_id
   order by p.created_at desc, p.id desc;
end;
$$;
comment on function app.member_deal_rows(uuid, uuid, text, text, uuid, integer) is
  'Task 6.1, DEC107, API067, API068: a member''s deals with context and other party (internal, no grant).';
