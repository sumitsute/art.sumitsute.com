import type { OrderRow } from "@/lib/orders";
import { OrderStatusRow } from "./OrderStatusRow";

interface OrderStatusListProps {
  orders: OrderRow[];
  onCancelOrder?: (orderId: string) => Promise<{ success?: boolean; error?: string }>;
}

export function OrderStatusList({ orders, onCancelOrder }: OrderStatusListProps) {
  if (orders.length === 0) return null;

  return (
    <div className="rounded-sm glass-hover">
      {orders.map((order, index) => (
        <div key={order.id} className={index > 0 ? "border-t border-white/5" : ""}>
          <OrderStatusRow order={order} onCancel={onCancelOrder} />
        </div>
      ))}
    </div>
  );
}