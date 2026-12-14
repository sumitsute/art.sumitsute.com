-- ============================================================
-- Migration 010: order_refunds and start_refund()
-- Description:
--   1. order_refunds keeps one row per refund or refund request:
--      who asked (system, buyer or admin), where it stands, why,
--      the owner's internal note, and what Razorpay did.
--        requested  -> approved | rejected     (buyer request after printing)
--        approved   -> processing | failed     (refund call to Razorpay)
--        processing -> processed | failed      (refund.* webhooks)
--      An order has at most one live refund: a requested, approved,
--      processing or processed row. A rejected or failed row allows
--      a new one.
--   2. Buyers can read their own refunds, but not admin_note.
--      Only the server writes, through its admin connection.
--   3. start_refund() claims a refund in one transaction: it moves
--      the order to 'refunding' only if it is still in one of the
--      given statuses, and inserts an 'approved' refund row. It
--      returns the row, or nothing if another request claimed the
--      order first. Only the request that gets a row calls
--      Razorpay, so a payment is never refunded twice.
--
-- Run before testing step 6.1. Safe to re-run.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. The table
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_refunds (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id             UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  requested_by         TEXT NOT NULL CHECK (requested_by IN ('system', 'buyer', 'admin')),
  status               TEXT NOT NULL DEFAULT 'requested'
                         CHECK (status IN ('requested', 'approved', 'rejected', 'processing', 'processed', 'failed')),
  reason               TEXT NOT NULL,
  admin_note           TEXT,
  amount_paise         INTEGER NOT NULL CHECK (amount_paise > 0),
  currency             TEXT NOT NULL,
  razorpay_payment_id  TEXT,
  razorpay_refund_id   TEXT,
  failure_reason       TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at           TIMESTAMPTZ,
  processed_at         TIMESTAMPTZ,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- At most one live refund per order.
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_refunds_one_live
  ON public.order_refunds (order_id)
  WHERE status IN ('requested', 'approved', 'processing', 'processed');

-- The refund.* webhooks find the row by Razorpay's refund id.
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_refunds_razorpay_refund_id
  ON public.order_refunds (razorpay_refund_id)
  WHERE razorpay_refund_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_order_refunds_status
  ON public.order_refunds (status, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'set_order_refunds_updated_at') THEN
    CREATE TRIGGER set_order_refunds_updated_at
      BEFORE UPDATE ON public.order_refunds
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END
$$;

COMMENT ON TABLE public.order_refunds IS 'One row per refund or refund request; written only by the server';
COMMENT ON COLUMN public.order_refunds.admin_note IS 'Internal note from the admin dashboard; never shown to the buyer';

-- ------------------------------------------------------------
-- 2. Who can read it
--    RLS limits buyers to their own orders' rows; column grants
--    hide admin_note. With no INSERT/UPDATE/DELETE policy and no
--    grants for them, buyers can't write.
-- ------------------------------------------------------------
ALTER TABLE public.order_refunds ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.order_refunds FROM anon, authenticated;
GRANT SELECT (
  id, order_id, requested_by, status, reason, amount_paise, currency,
  created_at, decided_at, processed_at
) ON public.order_refunds TO authenticated;

DROP POLICY IF EXISTS "Users can view their own order refunds" ON public.order_refunds;
CREATE POLICY "Users can view their own order refunds"
  ON public.order_refunds
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders
      WHERE orders.id = order_refunds.order_id
        AND orders.user_id = auth.uid()
    )
  );

-- ------------------------------------------------------------
-- 3. start_refund(): claim the order and record the refund
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_refund(
  p_order_id      UUID,
  p_from_statuses TEXT[],
  p_requested_by  TEXT,
  p_reason        TEXT,
  p_payment_id    TEXT,
  p_amount_paise  INTEGER,
  p_currency      TEXT
)
RETURNS SETOF public.order_refunds
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.orders
  SET status = 'refunding',
      razorpay_payment_id = COALESCE(razorpay_payment_id, p_payment_id)
  WHERE id = p_order_id
    AND status = ANY (p_from_statuses);

  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY
    INSERT INTO public.order_refunds (
      order_id, requested_by, status, reason,
      amount_paise, currency, razorpay_payment_id, decided_at
    )
    VALUES (
      p_order_id, p_requested_by, 'approved', p_reason,
      p_amount_paise, p_currency, p_payment_id, now()
    )
    RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.start_refund(UUID, TEXT[], TEXT, TEXT, TEXT, INTEGER, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_refund(UUID, TEXT[], TEXT, TEXT, TEXT, INTEGER, TEXT)
  TO service_role;

COMMIT;

-- ------------------------------------------------------------
-- Checks to run after (read-only):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'order_refunds';
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'order_refunds';
--   -- expected: one SELECT policy
--   SELECT grantee, privilege_type FROM information_schema.routine_privileges
--   WHERE routine_name = 'start_refund';
--   -- expected: EXECUTE for service_role (and the owner) only
-- ------------------------------------------------------------
