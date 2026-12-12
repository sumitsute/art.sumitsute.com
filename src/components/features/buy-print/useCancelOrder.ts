"use client";

import { useCallback } from "react";

export interface CancelOrderResult {
  success: boolean;
  error?: string;
}

export function useCancelOrder() {
  const cancelOrder = useCallback(async (orderId: string): Promise<CancelOrderResult> => {
    try {
      const response = await fetch("/api/orders/cancel-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: orderId }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.success) return { success: true };
      return { success: false, error: data?.error || "Couldn't cancel the order. Please try again." };
    } catch {
      return { success: false, error: "Network error. Please check your connection and try again." };
    }
  }, []);

  return { cancelOrder };
}
