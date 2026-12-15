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

  findById(
    supabase: SupabaseClient,
    refundId: string,
  ): Promise<{ data: RefundRow | null; error: unknown }>;

  findByRazorpayRefundId(
    supabase: SupabaseClient,
    razorpayRefundId: string,
  ): Promise<{ data: RefundRow | null; error: unknown }>;

  /** The payment's newest live refund (requested, approved, processing or processed), if any. */
  findLiveByPaymentId(
    supabase: SupabaseClient,
    razorpayPaymentId: string,
  ): Promise<{ data: RefundRow | null; error: unknown }>;

  /**
   * `refund.processed`: approved or processing → processed, with
   * `processed_at` and Razorpay's refund id. `data` is null when the row was
   * no longer approved or processing (another delivery got there first).
   */
  markProcessed(
    supabase: SupabaseClient,
    refundId: string,
    razorpayRefundId: string,
  ): Promise<{ data: RefundRow | null; error: unknown }>;

  /**
   * `refund.failed`: approved or processing → failed, with the reason and
   * Razorpay's refund id. `data` is null as for `markProcessed`.
   */
  markFailedByRazorpay(
    supabase: SupabaseClient,
    refundId: string,
    razorpayRefundId: string,
    failureReason: string,
  ): Promise<{ data: RefundRow | null; error: unknown }>;
}
