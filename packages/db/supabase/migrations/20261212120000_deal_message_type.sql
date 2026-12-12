-- Task 6.1 (plan/task-6.1.md, DEC106 d): the deal card is a message of its own type, as the offer
-- card. A new enum value cannot be used in the transaction that adds it, so it has its own
-- migration before 20261212120100_deals.sql. The contract and packages/domain/src/enums.ts list
-- the same values (tests keep them equal).
alter type public.message_type add value 'deal';
