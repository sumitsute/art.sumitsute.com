import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrderFlowContext } from "../order-flow-context";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { IOrderValidator } from "@/lib/orders/contracts/IOrderValidator";
import type { PaymentGateway } from "@/lib/orders/payment-gateway";
import { ORDER_AMOUNT_PAISE, ORDER_CURRENCY, ORDER_PRINT_SIZE } from "@/lib/orders/constants";
import type { CreateOrderResponse, InsertEventInput, OrderRow } from "@/lib/orders/types";
import { pickReusableOrder } from "@/lib/orders/order-reuse";

interface CreateOrderDeps {
  orderRepo: IOrderRepository;
  paymentGateway: PaymentGateway;
  orderNotifier: IOrderNotifier;
  validator: IOrderValidator;
}

type ResponseOrder = Pick<
  OrderRow,
  "id" | "razorpay_order_id" | "amount_paise" | "currency" | "image_title" | "image_filename"
>;

export class CreateOrderFlow {
  constructor(private deps: CreateOrderDeps) {}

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

      const validation = this.deps.validator.validateCreateOrderRequest(body);
      if (!validation.valid) {
        return NextResponse.json(
          { success: false, error: "Validation failed.", errors: validation.errors },
          { status: 400 },
        );
      }
      const orderRequest = validation.value;
      const { shipping } = orderRequest;

      // All reads and writes go through the admin connection (buyers can only
      // view orders); every query is filtered to this signed-in buyer.
      const admin = ctx.getAdminSupabase();

      const { data: openOrders, error: findError } =
        await this.deps.orderRepo.findPendingByUserAndImage(
          admin,
          ctx.user.id,
          orderRequest.imageFilename,
        );

      if (findError) {
        console.error("[create-razorpay-order] Failed to read open orders:", findError, {
          user_id: ctx.user.id,
        });
        return NextResponse.json(
          { success: false, error: "Failed to create order." },
          { status: 500 },
        );
      }

      // Every Buy leaves exactly one open order per image: the reused one or
      // the new one. All the buyer's other pending orders for it are replaced.
      const reusable = pickReusableOrder(openOrders, shipping, new Date());
      const replacedIds = openOrders
        .filter((order) => order.id !== reusable?.id)
        .map((order) => order.id);

      if (reusable) {
        await this.recordEvent(admin, {
          order_id: reusable.id,
          event: "order.checkout_reopened",
          metadata: {
            razorpay_order_id: reusable.razorpay_order_id,
            image_filename: reusable.image_filename,
            order_age_seconds: Math.round(
              (Date.now() - new Date(reusable.created_at).getTime()) / 1000,
            ),
            replaces: replacedIds,
          },
        });
        await this.cancelReplacedOrders(admin, ctx.user.id, replacedIds, reusable.id);
        return this.orderResponse(reusable, true);
      }

      const receipt = `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      let razorpayOrder: { id: string };
      try {
        razorpayOrder = await this.deps.paymentGateway.createOrder(receipt);
      } catch (err) {
        console.error("[create-razorpay-order] Razorpay call failed:", err);
        return NextResponse.json(
          { success: false, error: "Payment gateway error." },
          { status: 502 },
        );
      }

      const imageTitle = orderRequest.imageTitle || orderRequest.imageFilename;

      const { data: insertData, error: insertError } =
        await this.deps.orderRepo.insertPending(admin, {
          user_id: ctx.user.id,
          image_filename: orderRequest.imageFilename,
          image_src: orderRequest.imageSrc,
          image_title: imageTitle,
          amount_paise: ORDER_AMOUNT_PAISE,
          currency: ORDER_CURRENCY,
          print_size: ORDER_PRINT_SIZE,
          razorpay_order_id: razorpayOrder.id,
          shipping_name: shipping.name,
          shipping_phone: shipping.phone,
          shipping_email: shipping.email,
          shipping_address: shipping.address,
          shipping_city: shipping.city,
          shipping_pincode: shipping.pincode,
          shipping_state: shipping.state || "",
        });

      if (insertError || !insertData) {
        console.error(
          "[create-razorpay-order] DB insert failed:",
          insertError || "No data returned",
          { razorpay_order_id: razorpayOrder.id, user_id: ctx.user.id },
        );
        return NextResponse.json(
          { success: false, error: "Failed to create order." },
          { status: 500 },
        );
      }

      await this.recordEvent(admin, {
        order_id: insertData.id,
        event: "order.created",
        metadata: {
          razorpay_order_id: razorpayOrder.id,
          amount_paise: ORDER_AMOUNT_PAISE,
          image_filename: orderRequest.imageFilename,
          shipping_name: shipping.name,
          shipping_email: shipping.email,
          replaces: replacedIds,
        },
      });

      // Only after the new order exists: the buyer is never left with none.
      await this.cancelReplacedOrders(admin, ctx.user.id, replacedIds, insertData.id);

      void this.deps.orderNotifier.notifyOrderCreated(
        {
          id: insertData.id,
          image_filename: orderRequest.imageFilename,
          amount_paise: ORDER_AMOUNT_PAISE,
          shipping_name: shipping.name,
          shipping_email: shipping.email,
          print_size: ORDER_PRINT_SIZE,
          razorpay_order_id: razorpayOrder.id,
          razorpay_payment_id: null,
          razorpay_signature: null,
          status: "pending" as const,
          paid_at: null,
          cancelled_at: null,
          image_src: orderRequest.imageSrc,
          image_title: imageTitle,
          currency: ORDER_CURRENCY,
          user_id: ctx.user.id,
          shipping_phone: shipping.phone,
          shipping_address: shipping.address,
          shipping_city: shipping.city,
          shipping_pincode: shipping.pincode,
          shipping_state: shipping.state || "",
          tracking_company: null,
          tracking_url: null,
          tracking_number: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        razorpayOrder.id,
      );

      return this.orderResponse(
        {
          id: insertData.id,
          razorpay_order_id: razorpayOrder.id,
          amount_paise: ORDER_AMOUNT_PAISE,
          currency: ORDER_CURRENCY,
          image_title: imageTitle,
          image_filename: orderRequest.imageFilename,
        },
        false,
      );
    } catch (error: unknown) {
      console.error("[create-razorpay-order] Unexpected error:", error);
      return NextResponse.json(
        { success: false, error: "Internal server error" },
        { status: 500 },
      );
    }
  }

  /** The checkout details the browser needs, for a reused or a new order. */
  private orderResponse(order: ResponseOrder, reused: boolean): NextResponse {
    const body: CreateOrderResponse = {
      success: true,
      razorpay_order_id: order.razorpay_order_id,
      razorpay_key_id: process.env.RAZORPAY_KEY_ID || "",
      amount_paise: order.amount_paise,
      currency: order.currency,
      order_db_id: order.id,
      image_title: order.image_title || order.image_filename,
      reused,
    };
    return NextResponse.json(body);
  }

  /** Cancels the buyer's other open orders for this image, one event each. */
  private async cancelReplacedOrders(
    admin: SupabaseClient,
    userId: string,
    orderIds: string[],
    replacedBy: string,
  ): Promise<void> {
    if (orderIds.length === 0) return;

    const { data: cancelled, error } = await this.deps.orderRepo.cancelPendingByIds(
      admin,
      userId,
      orderIds,
    );

    if (error) {
      // The kept order is fine; the old ones stay pending until the next Buy
      // replaces them or the expiry job ends them.
      console.error("[create-razorpay-order] Failed to cancel replaced orders:", error, {
        user_id: userId,
        order_ids: orderIds,
      });
      return;
    }

    for (const order of cancelled) {
      await this.recordEvent(admin, {
        order_id: order.id,
        event: "order.cancelled",
        metadata: {
          reason: "replaced",
          replaced_by: replacedBy,
          from: "pending",
          to: "cancelled",
          actor: "buyer",
        },
      });
    }
  }

  /** Writes an order event and waits for it; a failed write is logged, not thrown. */
  private async recordEvent(admin: SupabaseClient, input: InsertEventInput): Promise<void> {
    const { error } = await this.deps.orderRepo.insertEvent(admin, input);
    if (error) {
      console.error("[create-razorpay-order] Failed to record event:", error, {
        order_id: input.order_id,
        event: input.event,
      });
    }
  }
}
