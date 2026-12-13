import type { OrderRow, ShippingFields } from "./types";
import { ORDER_AMOUNT_PAISE, ORDER_CURRENCY, ORDER_PRINT_SIZE } from "./constants";

/**
 * How old an open order can be and still be reopened by "Buy again".
 * Pending orders expire after 30 minutes (migration 008). Reopening must
 * leave the buyer time to pay before that, so the window is the expiry
 * minus the 10-minute checkout countdown: 20 minutes (Q7, revised).
 */
export const REUSE_WINDOW_MS = 20 * 60 * 1000;

const SHIPPING_FIELDS = [
  ["name", "shipping_name"],
  ["phone", "shipping_phone"],
  ["email", "shipping_email"],
  ["address", "shipping_address"],
  ["city", "shipping_city"],
  ["pincode", "shipping_pincode"],
  ["state", "shipping_state"],
] as const satisfies ReadonlyArray<readonly [keyof ShippingFields, keyof OrderRow]>;

/** True if the order ships to exactly these details. A missing state counts as "". */
export function hasSameShipping(order: OrderRow, shipping: ShippingFields): boolean {
  return SHIPPING_FIELDS.every(([field, column]) => (shipping[field] ?? "") === (order[column] ?? ""));
}

/**
 * The open order "Buy again" should reopen, or null if a new one is needed.
 * Reusable means: pending, same shipping details, today's price and size,
 * and created within the reuse window. The newest such order wins.
 */
export function pickReusableOrder(
  orders: readonly OrderRow[],
  shipping: ShippingFields,
  now: Date,
): OrderRow | null {
  const cutoff = now.getTime() - REUSE_WINDOW_MS;
  const createdAt = (order: OrderRow) => new Date(order.created_at).getTime();
  const reusable = orders.filter(
    (order) =>
      order.status === "pending" &&
      order.amount_paise === ORDER_AMOUNT_PAISE &&
      order.currency === ORDER_CURRENCY &&
      order.print_size === ORDER_PRINT_SIZE &&
      createdAt(order) > cutoff &&
      hasSameShipping(order, shipping),
  );
  reusable.sort((a, b) => createdAt(b) - createdAt(a));
  return reusable[0] ?? null;
}
