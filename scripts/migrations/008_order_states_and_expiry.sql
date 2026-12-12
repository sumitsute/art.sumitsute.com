-- ============================================================
-- Migration 008: order states, unique Razorpay order, state guard,
--                and the expiry function
-- Description:
--   1. orders.status allows the full state map (9 states).
--   2. razorpay_order_id is required and unique.
--   3. A trigger refuses any status change that is not an arrow
--      on the state map. Same-status updates (e.g. tracking) pass.
--   4. expire_stale_orders() moves orders pending for more than
--      30 minutes to 'expired' and logs one order_events row each,
--      in one statement. It is NOT scheduled here: the pg_cron job
--      (every 15 minutes) ships with step 6, once a late payment on
--      an expired order is refunded instead of failing. Until then
--      it can be run by hand: SELECT public.expire_stale_orders();
--   5. orders.fulfillment_status is marked unused: status is the
--      only source of truth. A later migration drops the column.
--
-- State map (keep in sync with src/lib/orders/order-status.ts):
--   pending   -> paid | cancelled | expired
--   paid      -> printing | refunding
--   printing  -> shipped
--   shipped   -> delivered
--   cancelled -> refunding   (late payment)
--   expired   -> refunding   (late payment)
--   refunding -> refunded
--
-- Pre-check 2026-12-12: 0 null and 0 duplicate razorpay_order_id.
-- Run once in the Supabase SQL editor. Safe to re-run.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. Status check: the full state map
-- ------------------------------------------------------------
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_status_check,
  ADD CONSTRAINT orders_status_check
    CHECK (status IN (
      -- state-list:begin
      'pending', 'paid', 'printing', 'shipped', 'delivered',
      'cancelled', 'expired', 'refunding', 'refunded'
      -- state-list:end
    ));

-- ------------------------------------------------------------
-- 2. razorpay_order_id: required and unique
--    The unique constraint's index replaces the plain one.
-- ------------------------------------------------------------
ALTER TABLE public.orders
  ALTER COLUMN razorpay_order_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_razorpay_order_id_key'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_razorpay_order_id_key UNIQUE (razorpay_order_id);
  END IF;
END
$$;

DROP INDEX IF EXISTS public.idx_orders_razorpay_order_id;

-- ------------------------------------------------------------
-- 3. State guard: only arrows on the map
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.orders_enforce_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF (OLD.status, NEW.status) IN (
    -- state-map:begin
    ('pending',   'paid'),
    ('pending',   'cancelled'),
    ('pending',   'expired'),
    ('paid',      'printing'),
    ('paid',      'refunding'),
    ('printing',  'shipped'),
    ('shipped',   'delivered'),
    ('cancelled', 'refunding'),
    ('expired',   'refunding'),
    ('refunding', 'refunded')
    -- state-map:end
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Order % cannot move from % to %', OLD.id, OLD.status, NEW.status
    USING ERRCODE = 'check_violation';
END;
$$;

DROP TRIGGER IF EXISTS enforce_status_transition ON public.orders;
CREATE TRIGGER enforce_status_transition
  BEFORE UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.orders_enforce_status_transition();

-- ------------------------------------------------------------
-- 4. Expiry function (scheduled by pg_cron in step 6)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_stale_orders()
RETURNS integer
LANGUAGE sql
SET search_path = ''
AS $$
  WITH expired AS (
    UPDATE public.orders
    SET status = 'expired'
    WHERE status = 'pending'
      AND created_at < now() - interval '30 minutes'
    RETURNING id
  ),
  logged AS (
    INSERT INTO public.order_events (order_id, event, metadata)
    SELECT id,
           'order.expired',
           jsonb_build_object('from', 'pending', 'to', 'expired', 'actor', 'expiry_job')
    FROM expired
    RETURNING 1
  )
  SELECT count(*)::integer FROM logged;
$$;

REVOKE EXECUTE ON FUNCTION public.expire_stale_orders() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- 5. fulfillment_status is unused
-- ------------------------------------------------------------
COMMENT ON COLUMN public.orders.fulfillment_status IS
  'UNUSED since migration 008: shipped/delivered live in orders.status. To be dropped.';

COMMENT ON COLUMN public.orders.status IS
  'Order state; only moves along the state map (see trigger enforce_status_transition)';

COMMIT;

-- ------------------------------------------------------------
-- Checks to run after (read-only):
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--     WHERE conname IN ('orders_status_check', 'orders_razorpay_order_id_key');
--   SELECT tgname FROM pg_trigger WHERE tgname = 'enforce_status_transition';
--   SELECT status, count(*) FROM public.orders GROUP BY 1;
-- ------------------------------------------------------------
