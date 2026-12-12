import type { OrderRow, CancellationRules } from "./types";

/**
 * Only unpaid (pending) orders can be cancelled. Once an order is paid it
 * cannot be cancelled, even before printing starts.
 */
export function canCancelOrder(
  status: OrderRow["status"],
  fulfillmentStatus: string | null | undefined,
): CancellationRules {
  if (status === "cancelled") {
    return { allowed: false, reason: "Order is already cancelled." };
  }

  if (fulfillmentStatus === "shipped" || fulfillmentStatus === "delivered") {
    return { allowed: false, reason: `Order has already been ${fulfillmentStatus}. Contact support.` };
  }

  if (status !== "pending") {
    return { allowed: false, reason: "Paid orders can't be cancelled." };
  }

  return { allowed: true, reason: null };
}
