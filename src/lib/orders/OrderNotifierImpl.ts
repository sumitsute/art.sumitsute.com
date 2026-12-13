import type { InsertEventInput, OrderRow } from "./types";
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
