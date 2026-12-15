import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { WebhookEventHandler, WebhookPayload } from "../WebhookEventHandlerRegistry";
import { recordOrderEvent } from "../../record-order-event";
import { describeError } from "../../describe-error";
import type { OrderRow } from "../../types";
import type { IRefundRepository } from "../../refunds/contracts";
import { SETTLEABLE_REFUND_STATUSES, type RefundRow } from "../../refunds/types";
import { describeRefund, toRefundSnapshot, type RefundSnapshot } from "../../refunds/razorpay-refund";
import { eventWriteFailed, WEBHOOK_SOURCE } from "./event-write-failed";

/** One delivery of a `refund.*` webhook, matched to its order. */
interface Delivery {
  supabase: SupabaseClient;
  order: OrderRow;
  refund: RefundSnapshot;
  event: string;
  webhookEventId: string;
}

/** How a delivery that changed nothing was settled, recorded as `outcome`. */
type RecordOnlyOutcome = "already_refunded" | "already_failed" | "unexpected_status" | "mismatch" | "order_not_refunding";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `refund.processed` and `refund.failed`. Acts on the refund's own `status`,
 * not on the event name, so a status we don't know is reported, not guessed:
 *   processed → refund row processed, order refunding → refunded
 *   failed    → refund row failed, order stays refunding, owner refunds by hand
 *   other     → recorded and sent to the owner; nothing changes
 * A refund this site didn't start is recorded and sent to the owner only.
 *
 * Safe to receive twice: each step only moves rows that are still in the
 * state before it. A failed database write answers 500 so Razorpay retries,
 * and the retry finishes what is left.
 */
export class RefundSettledHandler implements WebhookEventHandler {
  constructor(
    private orderRepo: IOrderRepository,
    private refundRepo: IRefundRepository,
    private orderNotifier: IOrderNotifier,
  ) {}

  async handle(
    supabase: SupabaseClient,
    parsed: WebhookPayload,
    webhookEventId: string,
  ): Promise<NextResponse> {
    const refund = toRefundSnapshot(parsed.payload?.refund?.entity);
    if (!refund) {
      return NextResponse.json({ status: "ignored" }, { status: 200 });
    }
    const razorpayOrderId = parsed.payload?.payment?.entity?.order_id;
    if (typeof razorpayOrderId !== "string" || !razorpayOrderId) {
      this.orderNotifier.notifyWebhookError(
        `${parsed.event} for a payment without a Razorpay order: ${describeRefund(refund)}`,
      );
      return NextResponse.json({ status: "order_not_found" }, { status: 200 });
    }

    const order = await this.orderRepo.findByRazorpayOrderId(supabase, razorpayOrderId);
    if (!order) {
      this.orderNotifier.notifyWebhookError(
        `${parsed.event} for a Razorpay order this site doesn't know: ${describeRefund(refund)}`,
        razorpayOrderId,
      );
      return NextResponse.json({ status: "order_not_found" }, { status: 200 });
    }

    const delivery: Delivery = { supabase, order, refund, event: parsed.event, webhookEventId };

    const found = await this.findRefundRow(delivery);
    if (found.error) {
      return this.databaseFailed(delivery, `Could not look up refund ${refund.id}`, found.error);
    }
    if (!found.data) {
      return this.outsideSite(delivery, "Refund not started by this site");
    }

    switch (refund.status) {
      case "processed":
        return this.processed(delivery, found.data);
      case "failed":
        return this.failed(delivery, found.data);
      default:
        return this.unexpectedStatus(delivery, found.data);
    }
  }

  /**
   * Our refund row for this Razorpay refund: by our row id in the refund's
   * notes, then by Razorpay's refund id, then by the payment's live refund
   * (the refund id may not be saved yet). A row only counts if it belongs to
   * this order and its saved ids, where set, are the same as Razorpay's.
   */
  private async findRefundRow({ supabase, order, refund }: Delivery): Promise<{
    data: RefundRow | null;
    error: unknown;
  }> {
    const lookups: Array<() => Promise<{ data: RefundRow | null; error: unknown }>> = [];
    const notedId = refund.notes.refund_id;
    if (notedId && UUID.test(notedId)) {
      lookups.push(() => this.refundRepo.findById(supabase, notedId));
    }
    lookups.push(() => this.refundRepo.findByRazorpayRefundId(supabase, refund.id));
    if (refund.payment_id) {
      const paymentId = refund.payment_id;
      lookups.push(() => this.refundRepo.findLiveByPaymentId(supabase, paymentId));
    }

    for (const lookup of lookups) {
      const { data, error } = await lookup();
      if (error) return { data: null, error };
      if (data && matches(data, order, refund)) return { data, error: null };
    }
    return { data: null, error: null };
  }

  private async processed(delivery: Delivery, row: RefundRow): Promise<NextResponse> {
    const settled = await this.settleRow(delivery, row, () =>
      this.refundRepo.markProcessed(delivery.supabase, row.id, delivery.refund.id),
    );
    if (settled instanceof NextResponse) return settled;
    const { row: settledRow, moved } = settled;

    if (settledRow.status !== "processed") {
      // A failed row can mean our refund call timed out after Razorpay made
      // the refund: warn before anyone refunds the payment a second time.
      const warning =
        settledRow.status === "failed"
          ? " Razorpay did refund this payment: don't refund it again by hand."
          : "";
      return this.mismatch(
        delivery,
        settledRow,
        `Razorpay says the refund was processed, but refund row ${settledRow.id} is ${settledRow.status}. Nothing changed.${warning}`,
      );
    }

    const { order } = delivery;
    if (order.status !== "refunding") {
      return this.orderNotRefunding(delivery, settledRow, moved, order.status);
    }

    const updated = await this.orderRepo.updateToRefunded(delivery.supabase, order.id);
    if (updated.error) {
      return this.databaseFailed(delivery, "Could not mark the order refunded", updated.error);
    }
    if (!updated.data) {
      // Moved since it was read, most likely by a copy of this webhook.
      const current = await this.orderRepo.findByRazorpayOrderId(delivery.supabase, order.razorpay_order_id);
      return this.orderNotRefunding(delivery, settledRow, moved, current?.status ?? "unknown");
    }

    // The order moved, so this message goes out once: a retry finds it refunded.
    this.orderNotifier.notifyRefundProcessed(updated.data, settledRow, delivery.refund);
    const recorded = await this.record(delivery, "order.refunded", {
      from: "refunding",
      to: "refunded",
      refund_id: settledRow.id,
    });
    if (!recorded) return eventWriteFailed();
    return NextResponse.json({ status: "refunded" }, { status: 200 });
  }

  /**
   * The refund row is processed, but the order isn't refunding. A repeat on a
   * refunded order is only recorded. Otherwise the row change (if this
   * delivery made it) gets its own event, and the owner is told what changed.
   */
  private async orderNotRefunding(
    delivery: Delivery,
    row: RefundRow,
    moved: boolean,
    orderStatus: string,
  ): Promise<NextResponse> {
    if (!moved && orderStatus === "refunded") {
      return this.recordOnly(delivery, row, "already_refunded");
    }

    const recorded = moved
      ? await this.record(delivery, "refund.processed", { refund_id: row.id, order_status: orderStatus })
      : await this.recordWebhook(delivery, row, "order_not_refunding");
    if (!recorded) return eventWriteFailed();

    const rowChange = moved
      ? `Refund row ${row.id} marked processed`
      : `Refund row ${row.id} was already processed`;
    const orderNote =
      orderStatus === "refunded"
        ? "the order was already refunded"
        : `the order is ${orderStatus} and was not changed`;
    this.orderNotifier.notifyRefundNeedsCheck(delivery.order, delivery.refund, `${rowChange}; ${orderNote}`);
    return NextResponse.json({ status: "order_not_refunding" }, { status: 200 });
  }

  private async failed(delivery: Delivery, row: RefundRow): Promise<NextResponse> {
    const failureReason = refundFailureReason(delivery.refund);
    const settled = await this.settleRow(delivery, row, () =>
      this.refundRepo.markFailedByRazorpay(delivery.supabase, row.id, delivery.refund.id, failureReason),
    );
    if (settled instanceof NextResponse) return settled;
    const { row: settledRow, moved } = settled;

    if (settledRow.status !== "failed") {
      return this.mismatch(
        delivery,
        settledRow,
        `Razorpay says the refund failed, but refund row ${settledRow.id} is ${settledRow.status}. Nothing changed; check it in Razorpay.`,
      );
    }
    if (!moved) {
      return this.recordOnly(delivery, settledRow, "already_failed");
    }

    // This delivery moved the row to failed, so the owner hears once. The
    // order stays refunding until the owner refunds by hand.
    this.orderNotifier.notifyRefundFailed(delivery.order, settledRow, failureReason);
    const recorded = await this.record(delivery, "refund.failed", {
      refund_id: settledRow.id,
      failure_reason: failureReason,
    });
    if (!recorded) return eventWriteFailed();
    return NextResponse.json({ status: "refund_failed" }, { status: 200 });
  }

  /** A refund status Razorpay may add later: report it, change nothing. */
  private async unexpectedStatus(delivery: Delivery, row: RefundRow): Promise<NextResponse> {
    const recorded = await this.recordWebhook(delivery, row, "unexpected_status");
    if (!recorded) return eventWriteFailed();
    this.orderNotifier.notifyOrderError(
      delivery.order,
      `${delivery.event} with refund status "${delivery.refund.status}", which this site doesn't handle. Nothing changed: ${describeRefund(delivery.refund)}`,
      { razorpayPaymentId: delivery.refund.payment_id ?? undefined },
    );
    return NextResponse.json({ status: "unexpected_status" }, { status: 200 });
  }

  /**
   * Moves the row with `settle` if it is still approved or processing, and
   * returns the row as it is afterwards, with `moved` true only if this
   * delivery moved it. A response means stop and answer it.
   */
  private async settleRow(
    delivery: Delivery,
    row: RefundRow,
    settle: () => Promise<{ data: RefundRow | null; error: unknown }>,
  ): Promise<{ row: RefundRow; moved: boolean } | NextResponse> {
    if (!isSettleable(row)) return { row, moved: false };

    const result = await settle();
    if (result.error) {
      return this.databaseFailed(delivery, `Could not update refund row ${row.id}`, result.error);
    }
    if (result.data) return { row: result.data, moved: true };

    // Another delivery moved it between the read and the update.
    const again = await this.refundRepo.findById(delivery.supabase, row.id);
    if (again.error || !again.data || isSettleable(again.data)) {
      return this.databaseFailed(delivery, `Refund row ${row.id} changed while being updated`, again.error);
    }
    return { row: again.data, moved: false };
  }

  /** A refund that doesn't belong to a refund this site started. */
  private async outsideSite(delivery: Delivery, why: string): Promise<NextResponse> {
    const { order, refund } = delivery;
    const refunded = refund.amount_paise;
    const partial = refunded !== null && refunded < order.amount_paise;
    const recorded = await this.record(delivery, "refund.outside_site", {
      order_status: order.status,
      partial,
    });
    if (!recorded) return eventWriteFailed();

    const notes = [why, `order stays ${order.status}`];
    if (refunded !== null && partial) {
      notes.push(`partial refund: ${rupees(refunded)} of ${rupees(order.amount_paise)}`);
    }
    this.orderNotifier.notifyRefundNeedsCheck(order, refund, notes.join(" · "));
    return NextResponse.json({ status: "recorded_outside_refund" }, { status: 200 });
  }

  /** Our refund row and Razorpay disagree: record it and tell the owner. */
  private async mismatch(delivery: Delivery, row: RefundRow, note: string): Promise<NextResponse> {
    const recorded = await this.recordWebhook(delivery, row, "mismatch");
    if (!recorded) return eventWriteFailed();
    this.orderNotifier.notifyRefundNeedsCheck(delivery.order, delivery.refund, note);
    return NextResponse.json({ status: "mismatch" }, { status: 200 });
  }

  /** A repeat of a refund event that was already applied. */
  private async recordOnly(delivery: Delivery, row: RefundRow, outcome: RecordOnlyOutcome): Promise<NextResponse> {
    const recorded = await this.recordWebhook(delivery, row, outcome);
    if (!recorded) return eventWriteFailed();
    return NextResponse.json({ status: outcome }, { status: 200 });
  }

  /** Answers 500 so Razorpay retries, and tells the owner. */
  private databaseFailed(delivery: Delivery, what: string, error: unknown): NextResponse {
    console.error(`[${WEBHOOK_SOURCE}] ${what}:`, error, {
      order_id: delivery.order.id,
      razorpay_refund_id: delivery.refund.id,
    });
    const detail = error ? `: ${describeError(error)}` : "";
    this.orderNotifier.notifyOrderError(
      delivery.order,
      `${delivery.event}: ${what}${detail}. Razorpay will retry. ${describeRefund(delivery.refund)}`,
      { razorpayPaymentId: delivery.refund.payment_id ?? undefined },
    );
    return NextResponse.json({ error: "Refund update failed" }, { status: 500 });
  }

  private recordWebhook(delivery: Delivery, row: RefundRow, outcome: RecordOnlyOutcome): Promise<boolean> {
    return this.record(delivery, "webhook.received", { refund_id: row.id, outcome });
  }

  /** Every event carries the webhook id and Razorpay's refund as sent. */
  private record(delivery: Delivery, event: string, metadata: Record<string, unknown>): Promise<boolean> {
    return recordOrderEvent(
      this.orderRepo,
      delivery.supabase,
      {
        order_id: delivery.order.id,
        event,
        metadata: {
          event: delivery.event,
          webhook_event_id: delivery.webhookEventId,
          ...metadata,
          razorpay_refund: delivery.refund,
        },
      },
      { source: WEBHOOK_SOURCE, alert: this.orderNotifier },
    );
  }
}

const rupees = (paise: number): string => `₹${(paise / 100).toFixed(2)}`;

function isSettleable(row: RefundRow): boolean {
  return SETTLEABLE_REFUND_STATUSES.includes(row.status);
}

function matches(row: RefundRow, order: OrderRow, refund: RefundSnapshot): boolean {
  if (row.order_id !== order.id) return false;
  if (row.razorpay_refund_id && row.razorpay_refund_id !== refund.id) return false;
  if (row.razorpay_payment_id && refund.payment_id && row.razorpay_payment_id !== refund.payment_id) {
    return false;
  }
  return true;
}

/** `refund.failed` carries no reason; keep what it does say. */
function refundFailureReason(refund: RefundSnapshot): string {
  const speeds = [
    refund.speed_requested && `speed requested ${refund.speed_requested}`,
    refund.speed_processed && `processed ${refund.speed_processed}`,
  ].filter(Boolean);
  const suffix = speeds.length ? ` (${speeds.join(", ")})` : "";
  return `Razorpay reported refund ${refund.id} failed${suffix}`;
}
