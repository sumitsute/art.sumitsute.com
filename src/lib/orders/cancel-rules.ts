import type { CancellationRules } from "./types";
import { ORDER_TRANSITIONS, type OrderStatus } from "./order-status";

/** Why an order in this status can't be cancelled. */
const REFUSAL_REASON: Partial<Record<OrderStatus, string>> = {
  cancelled: "Order is already cancelled.",
  expired: "Order has expired.",
  paid: "Paid orders can't be cancelled.",
  printing: "Paid orders can't be cancelled.",
  shipped: "Order has already been shipped. Contact support.",
  delivered: "Order has already been delivered. Contact support.",
  refunding: "Order is being refunded.",
  refunded: "Order is being refunded.",
};

/**
 * An order can be cancelled only if the state map has an arrow to
 * "cancelled" from its status: today that is pending alone. Paid orders
 * are never cancelled, even before printing starts.
 */
export function canCancelOrder(status: OrderStatus): CancellationRules {
  if (ORDER_TRANSITIONS[status].includes("cancelled")) {
    return { allowed: true, reason: null };
  }
  return { allowed: false, reason: REFUSAL_REASON[status] ?? "Order can't be cancelled." };
}
