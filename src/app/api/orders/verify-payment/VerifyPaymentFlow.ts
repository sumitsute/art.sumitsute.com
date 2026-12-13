import { NextResponse } from "next/server";
import type { OrderFlowContext } from "../order-flow-context";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { IOrderValidator } from "@/lib/orders/contracts/IOrderValidator";
import type { PaymentGateway } from "@/lib/orders/payment-gateway";
import type { InsertEventInput } from "@/lib/orders/types";
import { recordOrderEvent } from "@/lib/orders/record-order-event";

interface VerifyPaymentDeps {
  orderRepo: IOrderRepository;
  paymentGateway: PaymentGateway;
  orderNotifier: IOrderNotifier;
  validator: IOrderValidator;
}

export class VerifyPaymentFlow {
  constructor(private deps: VerifyPaymentDeps) {}

  async execute(request: Request, ctx: OrderFlowContext): Promise<NextResponse> {
    try {
      let body: Record<string, unknown>;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json(
          { success: false, error: "Invalid request body." },
          { status: 400 },
        );
      }

      const validation = this.deps.validator.validateVerifyPaymentRequest(body);
      if (!validation.valid) {
        return NextResponse.json(
          { success: false, error: "Missing required fields.", errors: validation.errors },
          { status: 400 },
        );
      }
      const paymentRequest = validation.value;

      const supabase = await ctx.getServerSupabase(ctx.user.accessToken);

      const { data: order, error: fetchError } = await this.deps.orderRepo.findById(
        supabase,
        ctx.user.id,
        paymentRequest.orderDbId,
      );

      if (fetchError || !order) {
        return NextResponse.json(
          { success: false, error: "Order not found." },
          { status: 404 },
        );
      }

      if (order.status === "paid") {
        await this.recordEvent(ctx, {
          order_id: order.id,
          event: "payment.duplicate_verify",
          metadata: {
            razorpay_order_id: paymentRequest.razorpayOrderId,
            razorpay_payment_id: paymentRequest.razorpayPaymentId,
          },
        });
        return NextResponse.json({
          success: true,
          message: "already_paid",
          order,
        });
      }

      if (order.razorpay_order_id !== paymentRequest.razorpayOrderId) {
        return NextResponse.json(
          { success: false, error: "Payment order mismatch." },
          { status: 400 },
        );
      }

      const isValidSignature = this.deps.paymentGateway.verifyPayment({
        razorpay_order_id: paymentRequest.razorpayOrderId,
        razorpay_payment_id: paymentRequest.razorpayPaymentId,
        razorpay_signature: paymentRequest.razorpaySignature,
      });

      if (!isValidSignature) {
        return NextResponse.json(
          { success: false, error: "Invalid payment signature." },
          { status: 400 },
        );
      }

      const { data: paidOrderRow, error: updateError, raceRecovered } =
        await this.deps.orderRepo.updateToPaid(ctx.getAdminSupabase(), {
          orderId: paymentRequest.orderDbId,
          paymentId: paymentRequest.razorpayPaymentId,
          signature: paymentRequest.razorpaySignature,
          paidAt: new Date().toISOString(),
        });

      if (updateError) {
        console.error(
          "[verify-payment] DB update failed:",
          updateError,
          { order_db_id: paymentRequest.orderDbId, razorpay_order_id: paymentRequest.razorpayOrderId },
        );
        return NextResponse.json(
          { success: false, error: "Failed to verify payment." },
          { status: 500 },
        );
      }

      if (!paidOrderRow) {
        return NextResponse.json(
          { success: false, error: "Failed to verify payment." },
          { status: 500 },
        );
      }

      if (raceRecovered) {
        await this.recordEvent(ctx, {
          order_id: paidOrderRow.id,
          event: "payment.duplicate_verify",
          metadata: {
            razorpay_order_id: paidOrderRow.razorpay_order_id,
            razorpay_payment_id: paidOrderRow.razorpay_payment_id,
          },
        });
        return NextResponse.json({
          success: true,
          message: "already_paid",
          order: paidOrderRow,
        });
      }

      await this.recordEvent(ctx, {
        order_id: paidOrderRow.id,
        event: "payment.verified",
        metadata: {
          razorpay_payment_id: paymentRequest.razorpayPaymentId,
          razorpay_order_id: paymentRequest.razorpayOrderId,
        },
      });

      await this.deps.orderNotifier.notifyPaymentVerified(paidOrderRow);

      return NextResponse.json({
        success: true,
        order: paidOrderRow,
      });
    } catch (error: unknown) {
      console.error("[verify-payment] Unexpected error:", error);
      return NextResponse.json(
        { success: false, error: "Internal server error" },
        { status: 500 },
      );
    }
  }

  /**
   * Writes an order event and waits for it. The buyer's payment is settled
   * either way; a lost event is logged and sent to the owner on Telegram.
   */
  private async recordEvent(ctx: OrderFlowContext, input: InsertEventInput): Promise<void> {
    await recordOrderEvent(this.deps.orderRepo, ctx.getAdminSupabase(), input, {
      source: "verify-payment",
      alert: this.deps.orderNotifier,
    });
  }
}
