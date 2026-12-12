import type { StatusDisplay } from "@/lib/orders/status-display";

interface OrderStatusBadgeProps {
  display: StatusDisplay;
}

const DOT: Record<StatusDisplay["color"], string> = {
  yellow: "bg-yellow-500",
  green: "bg-green-500",
  blue: "bg-blue-500",
  gray: "bg-gray-500",
};

const TEXT: Record<StatusDisplay["color"], string> = {
  yellow: "text-yellow-500",
  green: "text-green-500",
  blue: "text-blue-400",
  gray: "text-muted-foreground/50",
};

export function OrderStatusBadge({ display }: OrderStatusBadgeProps) {
  return (
    <div className="flex items-center gap-2">
      <span className={`inline-block h-2.5 w-2.5 rounded-full ${DOT[display.color]}`} />
      <span className={`text-sm font-semibold ${TEXT[display.color]}`}>{display.label}</span>
    </div>
  );
}
