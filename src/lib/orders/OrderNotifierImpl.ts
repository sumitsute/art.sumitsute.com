import type { InsertEventInput, OrderRow } from "./types";
import type { IOrderNotifier } from "./contracts/IOrderNotifier";
import type { TelegramNotifier } from "@/lib/notifications/types";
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
  ) {}

  async notifyOrderCreated(order: OrderRow, razorpayOrderId: string): Promise<void> {
    void this.telegramNotifier.notifyOrder(
      toOrderNotificationPayload(order, "order_created", { razorpayOrderId }),
    );
  }

  async notifyPaymentVerified(order: OrderRow): Promise<void> {
    this.ownerEmailSender(order).catch((err) => {
      console.error("[notifier] Owner email failed:", err);
    });
    this.buyerEmailSender(order).catch((err) => {
      console.error("[notifier] Buyer email failed:", err);
    });

    void this.telegramNotifier.notifyOrder(
      toOrderNotificationPayload(order, "payment_verified"),
    );
  }

  async notifyOrderCancelled(order: OrderRow): Promise<void> {
    void this.telegramNotifier.notifyOrder(
      toOrderNotificationPayload(order, "order_cancelled"),
    );
  }

  async notifyWebhookError(errorMessage: string, razorpayOrderId?: string): Promise<void> {
    void this.telegramNotifier.notifyOrder(
      toOrderErrorNotificationPayload(errorMessage, razorpayOrderId),
    );
  }

  async notifyEventWriteFailed(input: InsertEventInput): Promise<void> {
    void this.telegramNotifier.notifyOrder(
      toOrderErrorNotificationPayload(
        `Order history write failed: ${input.event} for order ${input.order_id}`,
      ),
    );
  }
}
