-- Task 7.8 (plan/task-7.8.md, DEC118 c, FR46, DEC36, DEC69): the first real version of the terms
-- and the privacy policy, 'trial-1', in force from 28 December 2026 (Asia/Riyadh). Every member
-- who acknowledged an older version (the local fixture draft-1) acknowledges this one before the
-- next market write (API119). The texts are in packages/i18n/src/ar/policies/, whose version and
-- date must equal the row in force: tests/integration/policy-pages.test.ts. A new version is a
-- new migration with the new text, never an update of a row. The community guidelines have no
-- version and no acknowledgment (DEC118 m).
insert into public.policy_version (policy_type, version, effective_at, path) values
  ('terms', 'trial-1', '2026-12-27T21:00:00Z', '/terms'),
  ('privacy', 'trial-1', '2026-12-27T21:00:00Z', '/privacy');
