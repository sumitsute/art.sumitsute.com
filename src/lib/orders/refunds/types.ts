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

/** Refunds that are still under way or done; at most one per order (migration 010). */
export const LIVE_REFUND_STATUSES: readonly RefundStatus[] = [
  "requested",
  "approved",
  "processing",
  "processed",
];

/** Refund rows that a `refund.processed` or `refund.failed` webhook can settle. */
export const SETTLEABLE_REFUND_STATUSES: readonly RefundStatus[] = ["approved", "processing"];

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
