import type { OrderStatus } from "../order-status";

export type RefundRequester = "system" | "buyer" | "admin";

export type RefundStatus =
  | "requested"
  | "approved"
  | "rejected"
  | "processing"
  | "processed"
  | "failed";

/** One row of `order_refunds` (migration 010). */
export interface RefundRow {
  id: string;
  order_id: string;
  requested_by: RefundRequester;
  status: RefundStatus;
  reason: string;
  admin_note: string | null;
  amount_paise: number;
  currency: string;
  razorpay_payment_id: string | null;
  razorpay_refund_id: string | null;
  failure_reason: string | null;
  created_at: string;
  decided_at: string | null;
  processed_at: string | null;
  updated_at: string;
}

export interface StartRefundInput {
  orderId: string;
  /** The order moves to `refunding` only if it is in one of these. */
  fromStatuses: readonly OrderStatus[];
  requestedBy: RefundRequester;
  reason: string;
  paymentId: string;
  amountPaise: number;
  currency: string;
}
