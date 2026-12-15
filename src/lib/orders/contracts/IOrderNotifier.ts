import type { InsertEventInput, OrderRow } from "../types";
import type { RefundRow } from "../refunds/types";
import type { RefundSnapshot } from "../refunds/razorpay-refund";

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
  /**
   * The refund failed: the owner refunds by hand, after checking Razorpay for
   * a refund that went through anyway (e.g. a call that timed out).
   */
  notifyRefundFailed(order: OrderRow, refund: RefundRow, failureReason: string): void;
  /** `refund.processed`: the money is back with the buyer; the order is refunded. */
  notifyRefundProcessed(order: OrderRow, refund: RefundRow, razorpayRefund: RefundSnapshot): void;
  /**
   * A refund the owner should look at: one this site didn't start (e.g. made
   * in Razorpay's dashboard), or one where Razorpay and our records disagree.
   * `note` says what happened and what changed.
   */
  notifyRefundNeedsCheck(order: OrderRow, razorpayRefund: RefundSnapshot, note: string): void;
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
