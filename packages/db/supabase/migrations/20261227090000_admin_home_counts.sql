-- Task m3 (plan/task-m3.md, DEC117 d and m): the numbers of the admin panel's home page and tabs.
-- FR54, DEC29, DEC77, DEC114 a, DEC115 b.
-- One read for souq_web, no API number in the contract. Each number is what the staff member may
-- open, with the same rules as the list it links to:
--  - open_reports: app.admin_report_counts (report_reviewer_allowed).
--  - suspended: app.admin_accounts with the state suspended; a banned account is not counted.
--  - hidden_*: app.admin_contents with moderation = hidden, per type (the tabs show each).
-- moderator_active: an active moderator exists, so a case has more than one reviewer; the panel
-- shows the assignment controls only then (DEC117 m). Presentation only: no write rule reads it.

create function app.admin_home_counts()
returns table (
  open_reports integer,
  suspended integer,
  hidden_listings integer,
  hidden_wanted integer,
  hidden_reviews integer,
  moderator_active boolean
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
      where l.moderation_hidden_at is not null
        and app.content_owner_visible(v_staff, l.seller_id)),
    (select pg_catalog.count(*)::integer from public.wanted_request w
      where w.moderation_hidden_at is not null
        and app.content_owner_visible(v_staff, w.requester_id)),
    (select pg_catalog.count(*)::integer from public.review v
      where v.moderation_hidden_at is not null
        and app.content_owner_visible(v_staff, v.author_id)),
    exists (
      select 1 from public.role_grant g
       where g.role = 'moderator' and g.revoked_at is null
         and app.staff_available(g.user_id));
end;
$$;
comment on function app.admin_home_counts() is
  'Task m3, DEC117 d and m: the panel''s numbers, each what the staff member may open, and whether an active moderator exists.';
revoke all on function app.admin_home_counts() from public;
grant execute on function app.admin_home_counts() to souq_web;
