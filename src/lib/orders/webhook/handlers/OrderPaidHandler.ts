import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { WebhookEventHandler, WebhookPayload } from "../WebhookEventHandlerRegistry";
import { recordOrderEvent } from "../../record-order-event";
import { eventWriteFailed, WEBHOOK_SOURCE } from "./event-write-failed";

export class OrderPaidHandler implements WebhookEventHandler {
  constructor(
    private orderRepo: IOrderRepository,
    private orderNotifier: IOrderNotifier,
  ) {}

  async handle(
    supabase: SupabaseClient,
    parsed: WebhookPayload,
    webhookEventId: string,
  ): Promise<NextResponse> {
    const razorpayOrderId =
      parsed.payload?.order?.entity?.razorpay_order_id ||
      parsed.payload?.order?.entity?.id;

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
        event: "order.paid",
        metadata: { webhook_event_id: webhookEventId, razorpay_order_id: razorpayOrderId },
      },
      { source: WEBHOOK_SOURCE, alert: this.orderNotifier },
    );

    if (!recorded) return eventWriteFailed();

    return NextResponse.json({ status: "logged" }, { status: 200 });
  }
}
