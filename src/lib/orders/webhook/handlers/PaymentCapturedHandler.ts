import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { WebhookEventHandler, WebhookPayload } from "../WebhookEventHandlerRegistry";
import { recordOrderEvent } from "../../record-order-event";
import type { InsertEventInput, OrderRow } from "../../types";
import {
  isLatePaymentStatus,
  isPaidStatus,
  isRefundStatus,
  LATE_PAYMENT_STATUSES,
} from "../../order-status";
import type { RefundService } from "../../refunds/RefundService";
import { eventWriteFailed, WEBHOOK_SOURCE } from "./event-write-failed";

/** The captured payment, as the webhook reports it. */
interface CapturedPayment {
  paymentId: string;
  razorpayOrderId: string;
  amountPaise?: number;
  currency?: string;
}

export class PaymentCapturedHandler implements WebhookEventHandler {
  constructor(
    private orderRepo: IOrderRepository,
    private orderNotifier: IOrderNotifier,
    private refunds: Pick<RefundService, "start">,
  ) {}

  async handle(
    supabase: SupabaseClient,
    parsed: WebhookPayload,
    webhookEventId: string,
  ): Promise<NextResponse> {
    const entity = parsed.payload?.payment?.entity;
    const paymentId = entity?.id;
    const razorpayOrderId = entity?.order_id;

    if (typeof paymentId !== "string" || typeof razorpayOrderId !== "string") {
      return NextResponse.json({ status: "ignored" }, { status: 200 });
    }
    const payment: CapturedPayment = {
      paymentId,
      razorpayOrderId,
      amountPaise: typeof entity?.amount === "number" ? entity.amount : undefined,
      currency: typeof entity?.currency === "string" ? entity.currency : undefined,
    };

    const order = await this.orderRepo.findByRazorpayOrderId(supabase, razorpayOrderId);

    if (!order) {
      this.orderNotifier.notifyWebhookError(
        `order_not_found for razorpay_order_id ${razorpayOrderId}`,
        razorpayOrderId,
      );
      return NextResponse.json({ status: "order_not_found" }, { status: 200 });
    }

    if (isLatePaymentStatus(order.status)) {
      return this.latePayment(supabase, order, payment, webhookEventId);
    }
    if (isRefundStatus(order.status)) {
      return this.refundUnderway(supabase, order, webhookEventId, paymentId);
    }
    if (isPaidStatus(order.status)) {
      return this.alreadyPaid(supabase, order, webhookEventId, paymentId, razorpayOrderId);
    }

    const { data: updatedOrderRow, error: updateError, raceRecovered } =
      await this.orderRepo.updateToPaid(supabase, {
        orderId: order.id,
        paymentId,
        signature: "",
        paidAt: new Date().toISOString(),
      });

    if (updateError) {
      // The order may have been cancelled or expired since it was read.
      const current = await this.orderRepo.findByRazorpayOrderId(supabase, razorpayOrderId);
      if (current && isLatePaymentStatus(current.status)) {
        return this.latePayment(supabase, current, payment, webhookEventId);
      }
      console.error(
        "[webhook] DB update failed:",
        updateError,
        { razorpay_order_id: razorpayOrderId },
      );
      // No webhook_event_id: the retry must not look like a duplicate.
      await recordOrderEvent(
        this.orderRepo,
        supabase,
        {
          order_id: order.id,
          event: "webhook.received",
          metadata: { event: "payment.captured", razorpay_payment_id: paymentId, outcome: "update_failed" },
        },
        { source: WEBHOOK_SOURCE, alert: this.orderNotifier },
      );
      this.orderNotifier.notifyOrderError(order, `DB update failed: ${updateError}`, {
        razorpayOrderId,
      });
      return NextResponse.json({ error: "Update failed" }, { status: 500 });
    }

    if (raceRecovered) {
      return this.alreadyPaid(supabase, order, webhookEventId, paymentId, razorpayOrderId);
    }

    const paidOrder = updatedOrderRow || order;

    const recorded = await this.record(supabase, paidOrder.id, webhookEventId, paymentId);

    // The order is paid now, so the paid emails go out exactly once, here,
    // after the response. A retry after a failed write finds the order paid
    // and only records it.
    this.orderNotifier.notifyPaymentVerified(paidOrder);

    if (!recorded) return eventWriteFailed();
    return NextResponse.json({ status: "marked_paid" }, { status: 200 });
  }

  /**
   * A payment landed on a cancelled or expired order: refund it. Only the
   * request that claims the order calls Razorpay; a retry finds it claimed.
   * Answers 500 only if nothing was claimed, so a retry can try again.
   */
  private async latePayment(
    supabase: SupabaseClient,
    order: OrderRow,
    payment: CapturedPayment,
    webhookEventId: string,
  ): Promise<NextResponse> {
    const outcome = await this.refunds.start(
      supabase,
      order,
      {
        fromStatuses: LATE_PAYMENT_STATUSES,
        requestedBy: "system",
        reason: `Late payment on a ${order.status} order`,
        paymentId: payment.paymentId,
        amountPaise: payment.amountPaise ?? order.amount_paise,
        currency: payment.currency ?? order.currency,
      },
      WEBHOOK_SOURCE,
    );

    if (outcome.kind === "claim_failed") {
      return NextResponse.json({ error: "Refund claim failed" }, { status: 500 });
    }
    if (!(await this.record(supabase, order.id, webhookEventId, payment.paymentId))) {
      return eventWriteFailed();
    }
    const status = {
      started: "refund_started",
      already_claimed: "refund_in_progress",
      refund_call_failed: "refund_needs_owner",
    }[outcome.kind];
    return NextResponse.json({ status }, { status: 200 });
  }

  /** A retry or duplicate for an order already being refunded: record it only. */
  private async refundUnderway(
    supabase: SupabaseClient,
    order: OrderRow,
    webhookEventId: string,
    paymentId: string,
  ): Promise<NextResponse> {
    if (!(await this.record(supabase, order.id, webhookEventId, paymentId))) {
      return eventWriteFailed();
    }
    return NextResponse.json({ status: "refund_in_progress" }, { status: 200 });
  }

  /**
   * The order was already paid (before this webhook, or by a racing request).
   * Record first: if the write fails, answer 500 and let Razorpay retry, so the
   * duplicate check has this webhook's ID next time.
   */
  private async alreadyPaid(
    supabase: SupabaseClient,
    order: OrderRow,
    webhookEventId: string,
    paymentId: string,
    razorpayOrderId: string,
  ): Promise<NextResponse> {
    if (!(await this.record(supabase, order.id, webhookEventId, paymentId))) {
      return eventWriteFailed();
    }
    this.orderNotifier.notifyAlreadyPaid(order, razorpayOrderId);
    return NextResponse.json({ status: "already_paid" }, { status: 200 });
  }

  /** Records this webhook delivery against the order; false if the write failed. */
  private record(
    supabase: SupabaseClient,
    orderId: string,
    webhookEventId: string,
    paymentId: string,
  ): Promise<boolean> {
    const input: InsertEventInput = {
      order_id: orderId,
      event: "webhook.received",
      metadata: { event: "payment.captured", webhook_event_id: webhookEventId, razorpay_payment_id: paymentId },
    };
    return recordOrderEvent(this.orderRepo, supabase, input, {
      source: WEBHOOK_SOURCE,
      alert: this.orderNotifier,
    });
  }
}
