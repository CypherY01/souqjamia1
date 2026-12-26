-- Task 7.5 (plan/task-7.5.md, DEC115 l): two decisions for a report on a member. A new enum value
-- cannot be used in the transaction that adds it, so they have their own migration before
-- 20261226100000_content_moderation.sql. The contract and packages/domain/src/enums.ts list the
-- same values (tests keep them equal). The two actions are in public.moderation_action already.
alter type public.report_decision add value 'reset_display_name';
alter type public.report_decision add value 'remove_avatar';
