import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase";
import {
  getContainer,
  ORDER_REPOSITORY,
  PAYMENT_GATEWAY,
  ORDER_NOTIFIER,
  WEBHOOK_EVENT_HANDLER_REGISTRY,
} from "@/lib/di";
import { WebhookFlow } from "./WebhookFlow";

export async function POST(request: Request) {
  const container = getContainer();
  try {
    const rawBody = await request.text();

    const signature = request.headers.get("X-Razorpay-Signature");
    if (!signature) {
      return NextResponse.json({ error: "Missing signature" }, { status: 401 });
    }

    const supabase = getAdminSupabase();

    const flow = new WebhookFlow({
      orderRepo: container.resolve(ORDER_REPOSITORY),
      paymentGateway: container.resolve(PAYMENT_GATEWAY),
      orderNotifier: container.resolve(ORDER_NOTIFIER),
      handlerRegistry: container.resolve(WEBHOOK_EVENT_HANDLER_REGISTRY),
    });

    return await flow.execute(
      rawBody,
      signature,
      supabase,
      request.headers.get("x-razorpay-event-id"),
    );
  } catch (error: unknown) {
    console.error("[webhook] Unexpected error:", error);
    container
      .resolve(ORDER_NOTIFIER)
      .notifyWebhookError(
        error instanceof Error ? error.message : "Webhook processing failed",
      );
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }
}
