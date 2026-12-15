import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import type { RazorpayRefundEntity } from "../refunds/razorpay-refund";

export interface WebhookPayload {
  /** Not in Razorpay's body today; the event id comes in the `x-razorpay-event-id` header. */
  id?: string;
  event: string;
  entity?: string;
  created_at?: number;
  payload: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        /** Captured amount, in paise. */
        amount?: number;
        currency?: string;
        error_code?: string | null;
        error_description?: string | null;
      };
    };
    order?: {
      entity?: {
        id?: string;
        razorpay_order_id?: string;
      };
    };
    /** In `refund.*` events, next to the refunded `payment`. */
    refund?: {
      entity?: RazorpayRefundEntity;
    };
  };
}

export interface WebhookEventHandler {
  handle(
    supabase: SupabaseClient,
    parsed: WebhookPayload,
    webhookEventId: string,
  ): Promise<NextResponse>;
}

export class WebhookEventHandlerRegistry {
  private handlers = new Map<string, WebhookEventHandler>();

  register(eventType: string, handler: WebhookEventHandler): void {
    this.handlers.set(eventType, handler);
  }

  getHandler(eventType: string): WebhookEventHandler | undefined {
    return this.handlers.get(eventType);
  }
}
