-- Task 8.2 (FR76, DEC42, DEC120): the role of the daily backup. It reads everything, because a
-- backup holds every table, and it writes nothing. The daily job signs in with it, so the
-- postgres password never leaves the owner (owner condition 4: if hosted Supabase refuses this
-- role, stop and ask).
--  - LOGIN without a password: nobody signs in until the owner sets one.
--  - pg_read_all_data: SELECT on every table and USAGE on every schema, and nothing else.
--  - BYPASSRLS: pg_dump refuses a table whose rows it could miss.
--  - It is not a server role: no app function is granted to it.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'souq_backup') then
    create role souq_backup login inherit bypassrls;
  end if;
end
$$;

alter role souq_backup with login inherit nocreatedb nocreaterole noreplication bypassrls;
comment on role souq_backup is 'DEC120: the daily backup. Reads every table, writes nothing.';

grant pg_read_all_data to souq_backup;

-- A second guard: a session of this role starts read only.
alter role souq_backup set default_transaction_read_only = on;

-- postgres may SET ROLE to it (integration tests), and gains nothing from it.
grant souq_backup to postgres with inherit false, set true;
