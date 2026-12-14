import type { SupabaseClient } from "@supabase/supabase-js";
import type { IRefundRepository } from "./contracts";
import type { RefundRow, StartRefundInput } from "./types";

export const RefundRepository: IRefundRepository = {
  async startRefund(supabase: SupabaseClient, input: StartRefundInput) {
    const { data, error } = await supabase.rpc("start_refund", {
      p_order_id: input.orderId,
      p_from_statuses: input.fromStatuses,
      p_requested_by: input.requestedBy,
      p_reason: input.reason,
      p_payment_id: input.paymentId,
      p_amount_paise: input.amountPaise,
      p_currency: input.currency,
    });

    if (error) return { data: null, error };
    const rows = (data ?? []) as RefundRow[];
    return { data: rows[0] ?? null, error: null };
  },

  async markSubmitted(supabase: SupabaseClient, refundId: string, razorpayRefundId: string) {
    const { error } = await supabase
      .from("order_refunds")
      .update({ status: "processing", razorpay_refund_id: razorpayRefundId })
      .eq("id", refundId)
      .eq("status", "approved");
    return { error };
  },

  async markFailed(supabase: SupabaseClient, refundId: string, failureReason: string) {
    const { error } = await supabase
      .from("order_refunds")
      .update({ status: "failed", failure_reason: failureReason })
      .eq("id", refundId)
      .eq("status", "approved");
    return { error };
  },
};
