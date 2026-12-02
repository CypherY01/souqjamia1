-- Task 5.6 (plan/task-5.6.md, DEC94 h): a closed context (sale, archive, a closed or expired
-- request, moderation hiding) cancels the unanswered meetup proposals with their own reason,
-- as offers do (offer_cancel_reason). In its own migration: a new enum value cannot be used in
-- the transaction that adds it (20261202090100_meetups.sql uses it).
alter type public.meetup_cancel_reason add value if not exists 'context_closed';
