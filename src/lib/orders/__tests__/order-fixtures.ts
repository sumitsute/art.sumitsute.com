import { ORDER_AMOUNT_PAISE, ORDER_CURRENCY, ORDER_PRINT_SIZE } from "../constants";
import type { OrderRow, ShippingFields } from "../types";

/** A fixed "now" for tests that depend on order age. */
export const NOW = new Date("2026-12-12T12:00:00Z");

export const minutesAgo = (minutes: number): string =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

export const testShipping: ShippingFields = {
  name: "Asha Rao",
  phone: "9876543210",
  email: "asha@example.com",
  address: "12 MG Road",
  city: "Pune",
  pincode: "411001",
  state: "Maharashtra",
};

/** A pending order for photo.webp, 5 minutes old, shipping to `testShipping`. */
export function makeOrder(overrides: Partial<OrderRow> = {}): OrderRow {
  return {
    id: "ord-1",
    user_id: "user-1",
    image_filename: "photo.webp",
    image_src: "/photo.webp",
    image_title: "Photo",
    amount_paise: ORDER_AMOUNT_PAISE,
    currency: ORDER_CURRENCY,
    print_size: ORDER_PRINT_SIZE,
    razorpay_order_id: "order_1",
    razorpay_payment_id: null,
    razorpay_signature: null,
    status: "pending",
    paid_at: null,
    shipping_name: testShipping.name,
    shipping_phone: testShipping.phone,
    shipping_email: testShipping.email,
    shipping_address: testShipping.address,
    shipping_city: testShipping.city,
    shipping_pincode: testShipping.pincode,
    shipping_state: testShipping.state ?? "",
    tracking_company: null,
    tracking_url: null,
    tracking_number: null,
    cancelled_at: null,
    created_at: minutesAgo(5),
    updated_at: minutesAgo(5),
    ...overrides,
  };
}
