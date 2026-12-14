import type {
  OrderNotificationPayload,
  OrderNotificationStatus,
} from "@/lib/notifications/types";
import type { OrderRow } from "./types";

type OrderNotificationDetails = Pick<
  OrderNotificationPayload,
  "errorMessage" | "note" | "razorpayOrderId" | "razorpayPaymentId"
>;

/**
 * Builds the Telegram order notification for a known order. The Razorpay ids
 * default to the ones stored on the order; pass `details` to override them or
 * to attach an error message.
 */
export function toOrderNotificationPayload(
  order: OrderRow,
  status: OrderNotificationStatus,
  details: OrderNotificationDetails = {},
): OrderNotificationPayload {
  return {
    status,
    order: {
      orderId: order.id,
      imageFilename: order.image_filename,
      amountPaise: order.amount_paise,
      buyerName: order.shipping_name,
      buyerEmail: order.shipping_email,
      printSize: order.print_size,
    },
    razorpayOrderId: order.razorpay_order_id,
    razorpayPaymentId: order.razorpay_payment_id ?? undefined,
    ...details,
  };
}

/** Builds the Telegram notification for an error that is not tied to a known order. */
export function toOrderErrorNotificationPayload(
  errorMessage: string,
  razorpayOrderId?: string,
): OrderNotificationPayload {
  return { status: "error", errorMessage, razorpayOrderId };
}
