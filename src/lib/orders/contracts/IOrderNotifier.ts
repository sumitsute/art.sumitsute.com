import type { InsertEventInput, OrderRow } from "../types";
import type { RefundRow } from "../refunds/types";

/**
 * Emails and Telegram messages about orders. Every method only schedules the
 * sends, to run after the response, and returns straight away. It never
 * throws; a failed send is logged.
 */
export interface IOrderNotifier {
  notifyOrderCreated(order: OrderRow, razorpayOrderId: string): void;
  /** The paid emails to the owner and the buyer, and a Telegram message. */
  notifyPaymentVerified(order: OrderRow): void;
  notifyOrderCancelled(order: OrderRow): void;
  /** A payment came in for an order that was already paid. */
  notifyAlreadyPaid(order: OrderRow, razorpayOrderId: string): void;
  /** Razorpay accepted a refund for this order. */
  notifyRefundStarted(order: OrderRow, refund: RefundRow, razorpayRefundId: string): void;
  /** The refund call failed: the owner has to refund it by hand. */
  notifyRefundFailed(order: OrderRow, refund: RefundRow, failureReason: string): void;
  /** Something went wrong with a known order, e.g. a failed payment. */
  notifyOrderError(order: OrderRow, errorMessage: string, ids?: OrderErrorIds): void;
  /** Something went wrong that isn't tied to a known order. */
  notifyWebhookError(errorMessage: string, razorpayOrderId?: string): void;
  /** An order-history row could not be written. */
  notifyEventWriteFailed(input: InsertEventInput): void;
}

export interface OrderErrorIds {
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
}
