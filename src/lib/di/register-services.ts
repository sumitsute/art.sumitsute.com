import type { Container } from "./container";
import {
  ORDER_REPOSITORY,
  PAYMENT_GATEWAY,
  ORDER_NOTIFIER,
  ORDER_VALIDATOR,
  TELEGRAM_NOTIFIER,
  WEBHOOK_EVENT_HANDLER_REGISTRY,
} from "./tokens";

import { OrderRepositoryImpl } from "@/lib/orders/OrderRepositoryImpl";
import { OrderNotifierImpl } from "@/lib/orders/OrderNotifierImpl";
import { OrderValidatorImpl } from "@/lib/orders/OrderValidatorImpl";
import { getPaymentGateway } from "@/lib/orders/payment-gateway";
import { telegramNotifier } from "@/lib/notifications/telegram-notifier";
import { sendOwnerOrderEmail, sendBuyerOrderEmail } from "@/lib/orders/email";
import { runAfterResponse } from "@/lib/background/after-response";
import { WebhookEventHandlerRegistry } from "@/lib/orders/webhook/WebhookEventHandlerRegistry";
import { PaymentCapturedHandler } from "@/lib/orders/webhook/handlers/PaymentCapturedHandler";
import { PaymentFailedHandler } from "@/lib/orders/webhook/handlers/PaymentFailedHandler";
import { OrderPaidHandler } from "@/lib/orders/webhook/handlers/OrderPaidHandler";
import { RefundSettledHandler } from "@/lib/orders/webhook/handlers/RefundSettledHandler";
import { RefundRepository } from "@/lib/orders/refunds/RefundRepository";
import { RefundService } from "@/lib/orders/refunds/RefundService";

export function registerServices(container: Container): void {
  const orderRepository = new OrderRepositoryImpl();
  const orderNotifier = new OrderNotifierImpl(
    sendOwnerOrderEmail,
    sendBuyerOrderEmail,
    telegramNotifier,
    runAfterResponse,
  );

  container.register(ORDER_REPOSITORY, orderRepository);
  container.register(PAYMENT_GATEWAY, getPaymentGateway());
  container.register(TELEGRAM_NOTIFIER, telegramNotifier);
  container.register(ORDER_NOTIFIER, orderNotifier);
  container.register(ORDER_VALIDATOR, new OrderValidatorImpl());

  const refundService = new RefundService({
    refundRepo: RefundRepository,
    orderRepo: orderRepository,
    paymentGateway: getPaymentGateway(),
    orderNotifier,
  });

  const webhookHandlers = new WebhookEventHandlerRegistry();
  webhookHandlers.register(
    "payment.captured",
    new PaymentCapturedHandler(orderRepository, orderNotifier, refundService),
  );
  webhookHandlers.register(
    "payment.failed",
    new PaymentFailedHandler(orderRepository, orderNotifier),
  );
  webhookHandlers.register("order.paid", new OrderPaidHandler(orderRepository, orderNotifier));
  // Both act on the refund's own status; refund.created and
  // refund.speed_changed are ignored.
  const refundSettled = new RefundSettledHandler(orderRepository, RefundRepository, orderNotifier);
  webhookHandlers.register("refund.processed", refundSettled);
  webhookHandlers.register("refund.failed", refundSettled);
  container.register(WEBHOOK_EVENT_HANDLER_REGISTRY, webhookHandlers);
}
