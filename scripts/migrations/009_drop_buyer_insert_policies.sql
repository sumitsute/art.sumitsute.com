-- ============================================================
-- Migration 009: buyers can only view orders and order events
-- Description:
--   The INSERT policies from migrations 001 and 004 only checked
--   that a row belongs to the buyer, so a signed-in buyer could
--   insert an order already marked 'paid' (any amount, any paid_at)
--   or add events to their own orders' history, straight from the
--   browser with the public key.
--
--   Since step 5.1 the server creates orders and events through its
--   admin connection, after its own checks. With RLS on and no
--   INSERT policy, every buyer insert is refused.
--
--   Buyers keep their SELECT policies: they still see their own
--   orders and events. UPDATE and DELETE were never allowed.
--
-- Run ONLY after the step 5.1 code (CreateOrderFlow inserting
-- through the admin connection) is running; with the old code,
-- creating an order fails. Safe to re-run.
-- ============================================================

BEGIN;

DROP POLICY IF EXISTS "Users can insert their own orders" ON public.orders;
DROP POLICY IF EXISTS "Users can insert their own order events" ON public.order_events;

COMMIT;

-- ------------------------------------------------------------
-- Checks to run after (read-only):
--   SELECT tablename, policyname, cmd FROM pg_policies
--   WHERE schemaname = 'public' AND tablename IN ('orders', 'order_events');
--   -- expected: only the two SELECT policies
-- ------------------------------------------------------------
