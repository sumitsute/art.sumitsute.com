import React from "react";
import type { OrderRow } from "@/lib/orders";
import { deriveDisplayStatus } from "@/lib/orders/status-display";
import { canCancelOrder } from "@/lib/orders/cancel-rules";
import { useCountdownTimer, formatCountdown } from "./useCountdownTimer";
import { CancelOrderButton } from "./CancelOrderButton";
import { OrderStatusBadge } from "./OrderStatusBadge";
import { OrderTrackingInfo } from "./OrderTrackingInfo";

interface OrderStatusRowProps {
  order: OrderRow | null;
  onCancel?: (orderId: string) => Promise<{ success?: boolean; error?: string }>;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleString("en-IN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function OrderStatusRow({ order, onCancel }: OrderStatusRowProps) {
  if (!order) return null;

  const display = deriveDisplayStatus(order.status);
  const cancelCheck = canCancelOrder(order.status);
  const showCancelButton = cancelCheck.allowed && onCancel;

  const isPending = order.status === "pending";

  const remainingMs = useCountdownTimer(order.created_at);
  const isRecent = remainingMs > 0;

  return (
    <div className="border-t border-white/10 px-4 pb-4 pt-3">
      <OrderStatusBadge display={display} />
      <p className={`mt-1 text-xs ${
        display.muted ? "text-muted-foreground/50" : "text-muted-foreground"
      }`}>
        ₹{order.amount_paise / 100} · {order.print_size}
        · {formatDate(order.paid_at ?? order.created_at)}
        {isPending && isRecent && ` · Awaiting payment · ${formatCountdown(remainingMs)}`}
      </p>
      {order.tracking_number && (
        <OrderTrackingInfo
          trackingNumber={order.tracking_number}
          trackingCompany={order.tracking_company}
          trackingUrl={order.tracking_url}
        />
      )}
      {showCancelButton && (
        <CancelOrderButton orderId={order.id} onCancel={onCancel} />
      )}
    </div>
  );
}
