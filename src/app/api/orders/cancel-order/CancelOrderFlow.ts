import { NextResponse } from "next/server";
import type { OrderFlowContext } from "../order-flow-context";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { IOrderValidator } from "@/lib/orders/contracts/IOrderValidator";
import { canCancelOrder } from "@/lib/orders/cancel-rules";
import { recordOrderEvent } from "@/lib/orders/record-order-event";

interface CancelOrderDeps {
  orderRepo: IOrderRepository;
  orderNotifier: IOrderNotifier;
  validator: IOrderValidator;
}

export class CancelOrderFlow {
  constructor(private deps: CancelOrderDeps) {}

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

      const validation = this.deps.validator.validateCancelOrderRequest(body);
      if (!validation.valid) {
        return NextResponse.json(
          { success: false, error: "order_id is required." },
          { status: 400 },
        );
      }
      const { orderId } = validation.value;

      const supabase = await ctx.getServerSupabase(ctx.user.accessToken);

      const { data: order, error: fetchError } = await this.deps.orderRepo.findById(
        supabase,
        ctx.user.id,
        orderId,
      );

      if (fetchError || !order) {
        return NextResponse.json(
          { success: false, error: "Order not found." },
          { status: 404 },
        );
      }

      const cancelCheck = canCancelOrder(order.status);

      if (!cancelCheck.allowed) {
        return NextResponse.json(
          { success: false, error: cancelCheck.reason || "Order cannot be cancelled." },
          { status: 400 },
        );
      }

      const adminSupabase = ctx.getAdminSupabase();

      const { data: cancelledOrder, error: updateError } =
        await this.deps.orderRepo.updateToCancelled(adminSupabase, orderId);

      if (updateError || !cancelledOrder) {
        console.error(
          "[cancel-order] DB update failed:",
          updateError || "No data returned",
          { order_id: orderId },
        );
        return NextResponse.json(
          { success: false, error: "Failed to cancel order." },
          { status: 500 },
        );
      }

      // The order is cancelled either way; a lost event is logged and sent to the owner.
      await recordOrderEvent(
        this.deps.orderRepo,
        adminSupabase,
        {
          order_id: orderId,
          event: "order.cancelled",
          metadata: { reason: "user_requested", from: "pending", to: "cancelled", actor: "buyer" },
        },
        { source: "cancel-order", alert: this.deps.orderNotifier },
      );

      void this.deps.orderNotifier.notifyOrderCancelled(cancelledOrder);

      return NextResponse.json({
        success: true,
        order: cancelledOrder,
      });
    } catch (error: unknown) {
      console.error("[cancel-order] Unexpected error:", error);
      return NextResponse.json(
        { success: false, error: "Internal server error" },
        { status: 500 },
      );
    }
  }
}
