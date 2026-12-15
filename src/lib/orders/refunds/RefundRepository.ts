import type { SupabaseClient } from "@supabase/supabase-js";
import type { IRefundRepository } from "./contracts";
import { LIVE_REFUND_STATUSES, SETTLEABLE_REFUND_STATUSES, type RefundRow, type StartRefundInput } from "./types";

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

  async findById(supabase: SupabaseClient, refundId: string) {
    const { data, error } = await supabase
      .from("order_refunds")
      .select("*")
      .eq("id", refundId)
      .maybeSingle();
    if (error) return { data: null, error };
    return { data: (data as RefundRow | null) ?? null, error: null };
  },

  async findByRazorpayRefundId(supabase: SupabaseClient, razorpayRefundId: string) {
    const { data, error } = await supabase
      .from("order_refunds")
      .select("*")
      .eq("razorpay_refund_id", razorpayRefundId)
      .maybeSingle();
    if (error) return { data: null, error };
    return { data: (data as RefundRow | null) ?? null, error: null };
  },

  async findLiveByPaymentId(supabase: SupabaseClient, razorpayPaymentId: string) {
    const { data, error } = await supabase
      .from("order_refunds")
      .select("*")
      .eq("razorpay_payment_id", razorpayPaymentId)
      .in("status", LIVE_REFUND_STATUSES)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return { data: null, error };
    return { data: (data as RefundRow | null) ?? null, error: null };
  },

  async markProcessed(supabase: SupabaseClient, refundId: string, razorpayRefundId: string) {
    const { data, error } = await supabase
      .from("order_refunds")
      .update({
        status: "processed",
        processed_at: new Date().toISOString(),
        razorpay_refund_id: razorpayRefundId,
      })
      .eq("id", refundId)
      .in("status", SETTLEABLE_REFUND_STATUSES)
      .select("*")
      .maybeSingle();
    if (error) return { data: null, error };
    return { data: (data as RefundRow | null) ?? null, error: null };
  },

  async markFailedByRazorpay(
    supabase: SupabaseClient,
    refundId: string,
    razorpayRefundId: string,
    failureReason: string,
  ) {
    const { data, error } = await supabase
      .from("order_refunds")
      .update({
        status: "failed",
        failure_reason: failureReason,
        razorpay_refund_id: razorpayRefundId,
      })
      .eq("id", refundId)
      .in("status", SETTLEABLE_REFUND_STATUSES)
      .select("*")
      .maybeSingle();
    if (error) return { data: null, error };
    return { data: (data as RefundRow | null) ?? null, error: null };
  },
};
