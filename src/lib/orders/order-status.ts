/**
 * The order state map. `status` is the only source of truth for where an
 * order is. Keep this in sync with the `orders_status_check` constraint and
 * the `orders_enforce_status_transition` trigger in
 * scripts/migrations/008_order_states_and_expiry.sql (a test checks it).
 */
export const ORDER_STATUSES = [
  "pending",
  "paid",
  "printing",
  "shipped",
  "delivered",
  "cancelled",
  "expired",
  "refunding",
  "refunded",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Allowed moves: each status lists the statuses it can go to next. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  pending: ["paid", "cancelled", "expired"],
  paid: ["printing", "refunding"],
  printing: ["shipped"],
  shipped: ["delivered"],
  delivered: [],
  // A payment that lands after cancel or expiry is refunded.
  cancelled: ["refunding"],
  expired: ["refunding"],
  refunding: ["refunded"],
  refunded: [],
};

/** True if `from → to` is an arrow on the state map. Staying put is allowed. */
export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return from === to || ORDER_TRANSITIONS[from].includes(to);
}

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && (ORDER_STATUSES as readonly string[]).includes(value);
}
