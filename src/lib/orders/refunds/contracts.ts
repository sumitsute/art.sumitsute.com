import type { SupabaseClient } from "@supabase/supabase-js";
import type { RefundRow, StartRefundInput } from "./types";

export interface IRefundRepository {
  /**
   * Claims the refund in one transaction (`start_refund()`): moves the order
   * to `refunding` and inserts an approved refund row. `data` is null when
   * the order was no longer in `fromStatuses`, i.e. someone else claimed it.
   */
  startRefund(
    supabase: SupabaseClient,
    input: StartRefundInput,
  ): Promise<{ data: RefundRow | null; error: unknown }>;

  /** Razorpay accepted the refund: approved → processing, with its refund id. */
  markSubmitted(
    supabase: SupabaseClient,
    refundId: string,
    razorpayRefundId: string,
  ): Promise<{ error: unknown }>;

  /** The refund call failed: approved → failed, with the reason. */
  markFailed(
    supabase: SupabaseClient,
    refundId: string,
    failureReason: string,
  ): Promise<{ error: unknown }>;
}
