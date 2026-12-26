-- DEC116 (26 December 2026): the student badge is cancelled for good, so nothing uploads a student
-- card any more. No request table was ever built (task 7.6 was not started).
--  - app.authorize_upload() (API037) refuses the purpose student_card, for every caller. It is the
--    only way a media_asset row is made.
--  - The two enum types of the request, which no column, function or code uses, are dropped.
--  - Left in place, unused: the labels student_card (media_purpose), revoke_badge
--    (moderation_action) and student_verification (notification_context_type), because columns,
--    CHECKs and function signatures depend on those types; and the always false *_student_badge
--    columns the public read functions return, which the server no longer selects.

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
  -- DEC116: no student cards any more.
  if p_purpose = 'student_card' then
    perform app.raise_api_error('VALIDATION_FAILED', 'purpose', 'not_allowed');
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
  'Task 4.1 and 5.3, API037, SEC08, RL09, DEC21, DEC116: a pending upload with its quarantine path and five-minute deadline.';

drop type public.student_verification_status;
drop type public.student_verification_reason;

comment on type public.media_purpose is 'student_card is unused since DEC116.';
comment on type public.moderation_action is 'revoke_badge is unused since DEC116.';
comment on type public.notification_context_type is 'student_verification is unused since DEC116.';
