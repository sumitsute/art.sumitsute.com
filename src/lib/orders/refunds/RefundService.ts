import type { SupabaseClient } from "@supabase/supabase-js";
import type { IOrderRepository } from "../contracts/IOrderRepository";
import type { IOrderNotifier } from "../contracts/IOrderNotifier";
import type { PaymentGateway } from "../payment-gateway";
import type { OrderRow } from "../types";
import { recordOrderEvent } from "../record-order-event";
import type { IRefundRepository } from "./contracts";
import type { RefundRow, StartRefundInput } from "./types";

export type RefundOutcome =
  /** Razorpay accepted the refund; `refund.processed` will finish it. */
  | { kind: "started"; refund: RefundRow; razorpayRefundId: string }
  /** Another request claimed this order first; nothing was done. */
  | { kind: "already_claimed" }
  /** Claimed, but Razorpay refused: the owner was told to refund by hand. */
  | { kind: "refund_call_failed"; refund: RefundRow; failureReason: string }
  /** The claim itself failed (database); nothing changed, safe to retry. */
  | { kind: "claim_failed"; error: unknown };

interface RefundServiceDeps {
  refundRepo: IRefundRepository;
  orderRepo: Pick<IOrderRepository, "insertEvent">;
  paymentGateway: Pick<PaymentGateway, "refundPayment">;
  orderNotifier: IOrderNotifier;
}

export type StartRefundRequest = Omit<StartRefundInput, "orderId">;

/**
 * Starts a refund the same way for every path (late payment, buyer cancel,
 * admin): claim the order, then call Razorpay only if this request won the
 * claim, so a payment is never refunded twice. Never throws.
 */
export class RefundService {
  constructor(private deps: RefundServiceDeps) {}

  async start(
    supabase: SupabaseClient,
    order: OrderRow,
    request: StartRefundRequest,
    source: string,
  ): Promise<RefundOutcome> {
    const { data: refund, error } = await this.deps.refundRepo.startRefund(supabase, {
      ...request,
      orderId: order.id,
    });

    if (error) {
      console.error(`[${source}] Refund claim failed:`, error, { order_id: order.id });
      this.deps.orderNotifier.notifyOrderError(
        order,
        `Could not start the refund (${request.reason}): ${describeError(error)}. Nothing was refunded yet.`,
        { razorpayPaymentId: request.paymentId },
      );
      return { kind: "claim_failed", error };
    }
    if (!refund) return { kind: "already_claimed" };

    await this.record(supabase, source, order.id, "order.refunding", {
      from: order.status,
      to: "refunding",
      reason: refund.reason,
      actor: refund.requested_by,
      refund_id: refund.id,
      razorpay_payment_id: refund.razorpay_payment_id,
      amount_paise: refund.amount_paise,
    });

    try {
      const result = await this.deps.paymentGateway.refundPayment({
        paymentId: request.paymentId,
        amountPaise: request.amountPaise,
        receipt: refund.id,
        notes: { order_id: order.id, refund_id: refund.id, reason: refund.reason },
      });
      const marked = await this.deps.refundRepo.markSubmitted(supabase, refund.id, result.id);
      if (marked.error) {
        console.error(`[${source}] Failed to save the Razorpay refund id:`, marked.error, {
          refund_id: refund.id,
          razorpay_refund_id: result.id,
        });
        this.deps.orderNotifier.notifyOrderError(
          order,
          `Refund ${result.id} went through, but saving it on refund row ${refund.id} failed: ${describeError(marked.error)}`,
          { razorpayPaymentId: request.paymentId },
        );
      }
      await this.record(supabase, source, order.id, "refund.submitted", {
        refund_id: refund.id,
        razorpay_refund_id: result.id,
        razorpay_status: result.status,
      });
      this.deps.orderNotifier.notifyRefundStarted(order, refund, result.id);
      return { kind: "started", refund, razorpayRefundId: result.id };
    } catch (err: unknown) {
      const failureReason = err instanceof Error ? err.message : String(err);
      console.error(`[${source}] Refund call failed:`, failureReason, { refund_id: refund.id });
      const marked = await this.deps.refundRepo.markFailed(supabase, refund.id, failureReason);
      if (marked.error) {
        console.error(`[${source}] Failed to mark the refund failed:`, marked.error, { refund_id: refund.id });
      }
      await this.record(supabase, source, order.id, "refund.call_failed", {
        refund_id: refund.id,
        failure_reason: failureReason,
      });
      this.deps.orderNotifier.notifyRefundFailed(order, refund, failureReason);
      return { kind: "refund_call_failed", refund, failureReason };
    }
  }

  /**
   * The claim already happened, so a lost event can't be fixed by a retry:
   * it is logged and sent to the owner, and the refund goes on.
   */
  private async record(
    supabase: SupabaseClient,
    source: string,
    orderId: string,
    event: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await recordOrderEvent(
      this.deps.orderRepo,
      supabase,
      { order_id: orderId, event, metadata },
      { source, alert: this.deps.orderNotifier },
    );
  }
}

/** Supabase errors are plain objects with a message, not Error instances. */
function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error);
}
