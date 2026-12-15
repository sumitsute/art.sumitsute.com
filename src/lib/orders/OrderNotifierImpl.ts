import type { InsertEventInput, OrderRow } from "./types";
import type { RefundRow } from "./refunds/types";
import { describeRefund, type RefundSnapshot } from "./refunds/razorpay-refund";
import type { IOrderNotifier, OrderErrorIds } from "./contracts/IOrderNotifier";
import type { TelegramNotifier, OrderNotificationPayload } from "@/lib/notifications/types";
import type { RunInBackground } from "@/lib/background/after-response";
import {
  toOrderErrorNotificationPayload,
  toOrderNotificationPayload,
} from "./order-notification-payload";

type OrderEmailSender = (order: OrderRow) => Promise<void>;

export class OrderNotifierImpl implements IOrderNotifier {
  constructor(
    private ownerEmailSender: OrderEmailSender,
    private buyerEmailSender: OrderEmailSender,
    private telegramNotifier: TelegramNotifier,
    private runInBackground: RunInBackground,
  ) {}

  notifyOrderCreated(order: OrderRow, razorpayOrderId: string): void {
    this.telegram(toOrderNotificationPayload(order, "order_created", { razorpayOrderId }));
  }

  notifyPaymentVerified(order: OrderRow): void {
    this.runInBackground("Owner order email", () => this.ownerEmailSender(order));
    this.runInBackground("Buyer order email", () => this.buyerEmailSender(order));
    this.telegram(toOrderNotificationPayload(order, "payment_verified"));
  }

  notifyOrderCancelled(order: OrderRow): void {
    this.telegram(toOrderNotificationPayload(order, "order_cancelled"));
  }

  notifyAlreadyPaid(order: OrderRow, razorpayOrderId: string): void {
    this.telegram(toOrderNotificationPayload(order, "already_paid", { razorpayOrderId }));
  }

  notifyRefundStarted(order: OrderRow, refund: RefundRow, razorpayRefundId: string): void {
    this.telegram(
      toOrderNotificationPayload(order, "refund_started", {
        note: `${refund.reason} · refund ${razorpayRefundId} · ₹${(refund.amount_paise / 100).toFixed(2)}`,
        razorpayPaymentId: refund.razorpay_payment_id ?? undefined,
      }),
    );
  }

  notifyRefundFailed(order: OrderRow, refund: RefundRow, failureReason: string): void {
    this.telegram(
      toOrderNotificationPayload(order, "error", {
        errorMessage: `Refund failed (${refund.reason}): ${failureReason}. Check Razorpay for an existing refund on ${refund.razorpay_payment_id ?? "this payment"} before refunding by hand.`,
        razorpayPaymentId: refund.razorpay_payment_id ?? undefined,
      }),
    );
  }

  notifyRefundProcessed(order: OrderRow, refund: RefundRow, razorpayRefund: RefundSnapshot): void {
    this.telegram(
      toOrderNotificationPayload(order, "refund_processed", {
        note: `${refund.reason} · ${describeRefund(razorpayRefund)}`,
        razorpayPaymentId: razorpayRefund.payment_id ?? refund.razorpay_payment_id ?? undefined,
      }),
    );
  }

  notifyRefundNeedsCheck(order: OrderRow, razorpayRefund: RefundSnapshot, note: string): void {
    this.telegram(
      toOrderNotificationPayload(order, "refund_needs_check", {
        note: `${note} · ${describeRefund(razorpayRefund)}`,
        razorpayPaymentId: razorpayRefund.payment_id ?? undefined,
      }),
    );
  }

  notifyOrderError(order: OrderRow, errorMessage: string, ids: OrderErrorIds = {}): void {
    this.telegram(toOrderNotificationPayload(order, "error", { errorMessage, ...ids }));
  }

  notifyWebhookError(errorMessage: string, razorpayOrderId?: string): void {
    this.telegram(toOrderErrorNotificationPayload(errorMessage, razorpayOrderId));
  }

  notifyEventWriteFailed(input: InsertEventInput): void {
    this.telegram(
      toOrderErrorNotificationPayload(
        `Order history write failed: ${input.event} for order ${input.order_id}`,
      ),
    );
  }

  private telegram(payload: OrderNotificationPayload): void {
    this.runInBackground(`Order Telegram message (${payload.status})`, () =>
      this.telegramNotifier.notifyOrder(payload),
    );
  }
}
