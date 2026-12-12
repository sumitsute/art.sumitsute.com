import { NextResponse } from "next/server";
import type { OrderFlowContext } from "../order-flow-context";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { IOrderValidator } from "@/lib/orders/contracts/IOrderValidator";
import type { PaymentGateway } from "@/lib/orders/payment-gateway";
import { ORDER_AMOUNT_PAISE, ORDER_CURRENCY, ORDER_PRINT_SIZE } from "@/lib/orders/constants";
import type { ShippingFields } from "@/lib/orders/types";

interface CreateOrderDeps {
  orderRepo: IOrderRepository;
  paymentGateway: PaymentGateway;
  orderNotifier: IOrderNotifier;
  validator: IOrderValidator;
}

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

      const supabase = await ctx.getServerSupabase(ctx.user.accessToken);

      try {
        await this.deps.orderRepo.cancelPendingForUserAndImage(
          supabase,
          ctx.user.id,
          orderRequest.imageFilename,
        );
      } catch {
        console.warn(
          "[create-razorpay-order] Failed to cancel stale pending orders, continuing.",
        );
      }

      const { data: insertData, error: insertError } =
        await this.deps.orderRepo.insertPending(supabase, {
          user_id: ctx.user.id,
          image_filename: orderRequest.imageFilename,
          image_src: orderRequest.imageSrc,
          image_title: orderRequest.imageTitle || orderRequest.imageFilename,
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

      const adminSupabase = ctx.getAdminSupabase();

      void this.deps.orderRepo.insertEvent(adminSupabase, {
        order_id: insertData.id,
        event: "order.created",
        metadata: {
          amount_paise: ORDER_AMOUNT_PAISE,
          image_filename: orderRequest.imageFilename,
          shipping_name: shipping.name,
          shipping_email: shipping.email,
        },
      });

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
          image_title: orderRequest.imageTitle || orderRequest.imageFilename,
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

      return NextResponse.json({
        success: true,
        razorpay_order_id: razorpayOrder.id,
        razorpay_key_id: process.env.RAZORPAY_KEY_ID || "",
        amount_paise: ORDER_AMOUNT_PAISE,
        currency: ORDER_CURRENCY,
        order_db_id: insertData.id,
        image_title: orderRequest.imageTitle || orderRequest.imageFilename,
      });
    } catch (error: unknown) {
      console.error("[create-razorpay-order] Unexpected error:", error);
      return NextResponse.json(
        { success: false, error: "Internal server error" },
        { status: 500 },
      );
    }
  }
}
