-- Local seed data (task 2.3, item 5 of plan/task-2.3.md). Clearly fake fixtures only, never real
-- people or campus names (CLAUDE.md). `pnpm db:reset` and `supabase start` apply it locally and
-- in CI; no hosted database runs it. Real colleges come from the owner's G02 file (task 7.7;
-- meeting points left Phase 1 with DEC96), the policy version in force from the migration of task
-- 7.8 (DEC118). No members and no passwords (SEC02).
-- tests/integration/reference-data.test.ts checks that every row here is a marked fixture.

insert into public.college (key, label_ar, label_en, display_order, source_ref) values
  ('test_college_1', 'كلية تجريبية 1', 'Test college 1', 1, 'fixture'),
  ('test_college_2', 'كلية تجريبية 2', 'Test college 2', 2, 'fixture'),
  ('test_college_3', 'كلية تجريبية 3', 'Test college 3', 3, 'fixture');

-- DEC36: an older draft version of each policy; the version in force comes from the migrations.
insert into public.policy_version (policy_type, version, effective_at, path) values
  ('terms', 'draft-1', '2026-01-01T00:00:00Z', '/terms'),
  ('privacy', 'draft-1', '2026-01-01T00:00:00Z', '/privacy');
