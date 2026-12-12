import type { OrderStatus } from "./order-status";

export interface StatusDisplay {
  label: string;
  color: "yellow" | "green" | "blue" | "gray";
  icon: string;
  /** The order is over without a print on its way: shown dimmed. */
  muted: boolean;
}

const DISPLAY: Record<OrderStatus, StatusDisplay> = {
  pending: { label: "Payment not completed", color: "yellow", icon: "clock", muted: false },
  paid: { label: "Payment Confirmed", color: "green", icon: "check", muted: false },
  printing: { label: "Printing", color: "green", icon: "printer", muted: false },
  shipped: { label: "Shipped", color: "blue", icon: "truck", muted: false },
  delivered: { label: "Delivered", color: "green", icon: "package", muted: false },
  cancelled: { label: "Order Cancelled", color: "gray", icon: "x", muted: true },
  expired: { label: "Order Expired", color: "gray", icon: "x", muted: true },
  refunding: { label: "Refund in progress", color: "blue", icon: "refresh", muted: false },
  refunded: { label: "Refunded", color: "gray", icon: "undo", muted: true },
};

export function deriveDisplayStatus(status: OrderStatus): StatusDisplay {
  return DISPLAY[status];
}
