import type { OrderRow } from "@/lib/orders";
import { OrderStatusList } from "./OrderStatusList";

interface OrderStatusSectionProps {
  orders: OrderRow[];
  loading: boolean;
  onCancelOrder?: (orderId: string) => Promise<{ success?: boolean; error?: string }>;
}

export function OrderStatusSection({ orders, loading, onCancelOrder }: OrderStatusSectionProps) {
  if (loading) {
    return (
      <div className="rounded-sm glass-hover">
        <div className="animate-pulse px-4 pb-4 pt-3">
          <div className="flex items-center gap-2">
            <div className="h-2.5 w-2.5 rounded-full bg-white/10" />
            <div className="h-4 w-40 rounded bg-white/10" />
          </div>
          <div className="mt-2 h-3 w-60 rounded bg-white/10" />
        </div>
      </div>
    );
  }

  if (orders.length > 0) {
    return <OrderStatusList orders={orders} onCancelOrder={onCancelOrder} />;
  }

  return null;
}
