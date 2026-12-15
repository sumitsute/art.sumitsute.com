import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { PaymentGateway } from "@/lib/orders/payment-gateway";
import type { WebhookEventHandlerRegistry, WebhookPayload } from "@/lib/orders/webhook/WebhookEventHandlerRegistry";

interface WebhookFlowDeps {
  orderRepo: IOrderRepository;
  paymentGateway: PaymentGateway;
  orderNotifier: IOrderNotifier;
  handlerRegistry: WebhookEventHandlerRegistry;
}

export class WebhookFlow {
  constructor(private deps: WebhookFlowDeps) {}

  /**
   * `eventIdHeader` is Razorpay's `x-razorpay-event-id`, unique per event and
   * the same on every retry: the duplicate check's key when present.
   */
  async execute(
    rawBody: string,
    signature: string,
    supabase: SupabaseClient,
    eventIdHeader: string | null = null,
  ): Promise<NextResponse> {
    if (!this.deps.paymentGateway.verifyWebhook(rawBody, signature)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    let parsed: WebhookPayload;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ status: "ignored" }, { status: 200 });
    }

    const handler = this.deps.handlerRegistry.getHandler(parsed.event);
    if (!handler) {
      return NextResponse.json({ status: "ignored" }, { status: 200 });
    }

    const webhookEventId = extractWebhookEventId(parsed, eventIdHeader);

    const existing = await this.deps.orderRepo.findEventByMetadataKey(
      supabase,
      "webhook_event_id",
      webhookEventId,
    );

    if (existing) {
      return NextResponse.json({ status: "duplicate" }, { status: 200 });
    }

    return handler.handle(supabase, parsed, webhookEventId);
  }
}

/**
 * Razorpay's event id header first. Without it, a key built from the event,
 * the Razorpay order and the event time, which a retry repeats too.
 */
export function extractWebhookEventId(parsed: WebhookPayload, eventIdHeader: string | null): string {
  const header = eventIdHeader?.trim();
  if (header) return header;
  if (parsed.id) return parsed.id;
  const razorpayOrderId =
    parsed.payload?.payment?.entity?.order_id ||
    parsed.payload?.order?.entity?.razorpay_order_id ||
    parsed.payload?.order?.entity?.id ||
    "";
  return `${parsed.event}_${razorpayOrderId}_${parsed.created_at || Date.now()}`;
}
