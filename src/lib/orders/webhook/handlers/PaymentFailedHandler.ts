import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { TelegramNotifier } from "@/lib/notifications/types";
import type { WebhookEventHandler, WebhookPayload } from "../WebhookEventHandlerRegistry";
import { toOrderNotificationPayload } from "../../order-notification-payload";
import { recordOrderEvent } from "../../record-order-event";
import { eventWriteFailed, WEBHOOK_SOURCE } from "./event-write-failed";

export class PaymentFailedHandler implements WebhookEventHandler {
  constructor(
    private orderRepo: IOrderRepository,
    private orderNotifier: IOrderNotifier,
    private telegramNotifier: TelegramNotifier,
  ) {}

  async handle(
    supabase: SupabaseClient,
    parsed: WebhookPayload,
    webhookEventId: string,
  ): Promise<NextResponse> {
    const paymentId = parsed.payload?.payment?.entity?.id;
    const razorpayOrderId = parsed.payload?.payment?.entity?.order_id;
    const errorCode = parsed.payload?.payment?.entity?.error_code;
    const errorDesc = parsed.payload?.payment?.entity?.error_description;

    if (typeof razorpayOrderId !== "string") {
      return NextResponse.json({ status: "ignored" }, { status: 200 });
    }

    const order = await this.orderRepo.findByRazorpayOrderId(supabase, razorpayOrderId);

    if (!order) {
      return NextResponse.json({ status: "order_not_found" }, { status: 200 });
    }

    const recorded = await recordOrderEvent(
      this.orderRepo,
      supabase,
      {
        order_id: order.id,
        event: "payment.failed",
        metadata: {
          webhook_event_id: webhookEventId,
          razorpay_payment_id: paymentId,
          error_code: errorCode,
          error_description: errorDesc,
        },
      },
      { source: WEBHOOK_SOURCE, alert: this.orderNotifier },
    );

    if (!recorded) {
      // Retry before the payment-failed alert, so the owner gets it once.
      return eventWriteFailed();
    }

    void this.telegramNotifier.notifyOrder(
      toOrderNotificationPayload(order, "error", {
        errorMessage: `Payment failed: ${errorDesc || errorCode || "Unknown error"}`,
        razorpayOrderId,
        razorpayPaymentId: paymentId,
      }),
    );

    return NextResponse.json({ status: "logged" }, { status: 200 });
  }
}
