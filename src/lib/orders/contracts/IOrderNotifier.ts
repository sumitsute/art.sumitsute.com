import type { InsertEventInput, OrderRow } from "../types";

export interface IOrderNotifier {
  notifyOrderCreated(order: OrderRow, razorpayOrderId: string): Promise<void>;
  notifyPaymentVerified(order: OrderRow): Promise<void>;
  notifyOrderCancelled(order: OrderRow): Promise<void>;
  notifyWebhookError(errorMessage: string, razorpayOrderId?: string): Promise<void>;
  /** Tells the owner an order-history row could not be written. */
  notifyEventWriteFailed(input: InsertEventInput): Promise<void>;
}
