-- DEC105 (plan/task-wa.md): the seller's optional WhatsApp number in conversations. API121 to
-- API123.
--  1. public.member_whatsapp: one number per member, E.164, off by default. RLS on, no grant.
--  2. app.whatsapp_state_for(): what a party of a conversation sees (DEC105 b, c):
--       available    the buyer, the seller's number on and the seller has written in it;
--       after_reply  the buyer, the seller's number on and no message from the seller yet;
--       shown        the seller, whose number the buyer can open now;
--       none         anything else, with no reason: a block either way (DEC95), a party
--                    hidden or restricted (DEC89), the number off or absent.
--  3. app.my_whatsapp() (API121), app.set_whatsapp() (API122), app.whatsapp_state() (the
--     conversation page and API053) and app.whatsapp_link() (API123).
--  4. A deletion request deletes the number at once (DEC105 h), by trigger on account_control.
-- The number never goes to the audit, notifications, email or logs (DEC105 i): no function here
-- audits or notifies.

-- 1. The table.
create table public.member_whatsapp (
  user_id uuid primary key references public.profile (id),
  country text not null,
  e164 text not null,
  enabled boolean not null default false,
  version integer not null default 1,
  updated_at timestamptz not null default app.app_now(),
  constraint member_whatsapp_country check (country ~ '^[A-Z]{2}$'),
  constraint member_whatsapp_e164 check (e164 ~ '^\+[1-9][0-9]{7,14}$'),
  constraint member_whatsapp_version check (version >= 1)
);
alter table public.member_whatsapp enable row level security;
comment on table public.member_whatsapp is
  'DEC105: a member''s optional WhatsApp number (E.164), off by default. RLS on, no grant.';

-- 2. What a party sees. Internal, no grant.
create function app.whatsapp_state_for(p_member uuid, p_conversation uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select case
             when not (w.enabled
                       and not app.pair_blocked(c.buyer_id, c.seller_id)
                       and not bp.hidden_from_public
                       and not sp.hidden_from_public) then 'none'
             when p_member = c.buyer_id and replied.yes then 'available'
             when p_member = c.buyer_id then 'after_reply'
             when replied.yes then 'shown'
             else 'none'
           end
      from public.conversation c
      join public.profile bp on bp.id = c.buyer_id
      join public.profile sp on sp.id = c.seller_id
      left join public.member_whatsapp w on w.user_id = c.seller_id
      cross join lateral (
        select exists (
          select 1 from public.message m
           where m.conversation_id = c.id and m.sender_id = c.seller_id
        ) as yes
      ) replied
     where c.id = p_conversation
       and p_member in (c.buyer_id, c.seller_id)
       and w.user_id is not null
  ), 'none')
$$;
comment on function app.whatsapp_state_for(uuid, uuid) is
  'DEC105 b and c: available, after_reply, shown or none for a party of the conversation.';
revoke all on function app.whatsapp_state_for(uuid, uuid) from public;

-- 3a. API121: the session member's own number, or no row.
create function app.my_whatsapp()
returns table (country text, e164 text, enabled boolean, version integer, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  return query
  select w.country, w.e164, w.enabled, w.version, w.updated_at
    from public.member_whatsapp w
   where w.user_id = v_member;
end;
$$;
comment on function app.my_whatsapp() is 'DEC105, API121: the session member''s own number, or no row.';
revoke all on function app.my_whatsapp() from public;
grant execute on function app.my_whatsapp() to souq_web;

-- 3b. API122: adds, changes, switches or deletes (p_e164 null) the session member's number, with
-- expected_version (0 when there is none). The server checked the number for its country
-- (libphonenumber-js); the CHECKs keep the format. A request that changes nothing returns the
-- same version and is not counted; a real change counts in DEC105:hour (10, DEC105 i).
create function app.set_whatsapp(
  p_country text, p_e164 text, p_enabled boolean, p_expected_version integer
)
returns table (country text, e164 text, enabled boolean, version integer, updated_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
  v_now timestamptz := app.app_now();
  v_row public.member_whatsapp;
begin
  if p_expected_version is null or p_expected_version < 0 then
    perform app.raise_api_error('VALIDATION_FAILED', 'expected_version', 'invalid');
  end if;
  select * into v_row from public.member_whatsapp w where w.user_id = v_member for update;
  if coalesce(v_row.version, 0) <> p_expected_version then
    perform app.raise_api_error('STATE_CONFLICT');
  end if;

  if p_e164 is null then
    if v_row.user_id is not null then
      perform app.rate_limit_take('DEC105:hour',
        pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 10, '1 hour');
      delete from public.member_whatsapp w where w.user_id = v_member;
    end if;
    return;
  end if;

  if p_country is null or p_country !~ '^[A-Z]{2}$' then
    perform app.raise_api_error('VALIDATION_FAILED', 'country', 'invalid');
  end if;
  if p_e164 !~ '^\+[1-9][0-9]{7,14}$' then
    perform app.raise_api_error('VALIDATION_FAILED', 'number', 'invalid');
  end if;
  if p_enabled is null then
    perform app.raise_api_error('VALIDATION_FAILED', 'enabled', 'required');
  end if;

  if v_row.user_id is not null
     and v_row.country = p_country and v_row.e164 = p_e164 and v_row.enabled = p_enabled then
    return query select v_row.country, v_row.e164, v_row.enabled, v_row.version, v_row.updated_at;
    return;
  end if;

  perform app.rate_limit_take('DEC105:hour',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 10, '1 hour');
  return query
  insert into public.member_whatsapp as w (user_id, country, e164, enabled, version, updated_at)
  values (v_member, p_country, p_e164, p_enabled, 1, v_now)
  on conflict (user_id) do update
     set country = excluded.country, e164 = excluded.e164, enabled = excluded.enabled,
         version = w.version + 1, updated_at = v_now
  returning w.country, w.e164, w.enabled, w.version, w.updated_at;
end;
$$;
comment on function app.set_whatsapp(text, text, boolean, integer) is
  'DEC105, API122: adds, changes, switches or deletes the session member''s number.';
revoke all on function app.set_whatsapp(text, text, boolean, integer) from public;
grant execute on function app.set_whatsapp(text, text, boolean, integer) to souq_web;

-- 3c. The conversation page and API053: what the session member sees, or no row for a third
-- party (the same answer as an unknown id).
create function app.whatsapp_state(p_conversation uuid)
returns table (state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.member_read_actor();
begin
  if p_conversation is null or not rls.is_conversation_participant(p_conversation) then
    return;
  end if;
  return query select app.whatsapp_state_for(v_member, p_conversation);
end;
$$;
comment on function app.whatsapp_state(uuid) is
  'DEC105 b and c: the session member''s WhatsApp state in one of their conversations.';
revoke all on function app.whatsapp_state(uuid) from public;
grant execute on function app.whatsapp_state(uuid) to souq_web;

-- 3d. API123: the seller's number and the context's title for the buyer, only in the state
-- available (DEC105 b, c, e); anything else is NOT_FOUND, with no reason. 30 links per member
-- and hour (DEC105:link), counted on success.
create function app.whatsapp_link(p_conversation uuid)
returns table (e164 text, title text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member uuid := app.assert_active_member();
begin
  if p_conversation is null
     or not rls.is_conversation_participant(p_conversation)
     or app.whatsapp_state_for(v_member, p_conversation) <> 'available' then
    perform app.raise_api_error('NOT_FOUND');
  end if;
  perform app.rate_limit_take('DEC105:link',
    pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 30, '1 hour');
  return query
  select w.e164, coalesce(l.title, r.title, '')
    from public.conversation c
    join public.member_whatsapp w on w.user_id = c.seller_id
    left join public.listing l on l.id = c.listing_id
    left join public.wanted_request r on r.id = c.wanted_id
   where c.id = p_conversation;
end;
$$;
comment on function app.whatsapp_link(uuid) is
  'DEC105, API123: the seller''s number and the context title for the buyer, else NOT_FOUND.';
revoke all on function app.whatsapp_link(uuid) from public;
grant execute on function app.whatsapp_link(uuid) to souq_web;

-- 4. DEC105 h: a deletion request deletes the number in the same transaction. A trigger function
-- that writes a table is security definer with no grant (CLAUDE.md, task 3.1).
create function app.delete_whatsapp_on_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.deletion_requested_at is null and new.deletion_requested_at is not null then
    delete from public.member_whatsapp w where w.user_id = new.user_id;
  end if;
  return new;
end;
$$;
comment on function app.delete_whatsapp_on_deletion() is
  'DEC105 h: a deletion request deletes the member''s WhatsApp number at once.';
revoke all on function app.delete_whatsapp_on_deletion() from public;
create trigger account_control_whatsapp
  after update of deletion_requested_at on public.account_control
  for each row execute function app.delete_whatsapp_on_deletion();
