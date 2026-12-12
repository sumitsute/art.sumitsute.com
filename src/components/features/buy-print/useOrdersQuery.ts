"use client";

import { useEffect, useState, useCallback } from "react";
import type { OrderRow } from "@/lib/orders";

export function useOrdersQuery(imageFilename: string, enabled: boolean) {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchKey, setFetchKey] = useState(0);

  const refresh = useCallback(() => {
    setFetchKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    if (!enabled) {
      setOrders([]);
      setLoading(false);
      return;
    }

    // Drop the previous image's orders so they are never shown for this one.
    setOrders([]);
    setLoading(true);

    const controller = new AbortController();

    fetch(
      `/api/orders?image_filename=${encodeURIComponent(imageFilename)}`,
      { signal: controller.signal },
    )
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data.success) {
          setOrders(data.orders);
        }
        setLoading(false);
      })
      .catch(() => {
        setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, fetchKey, imageFilename]);

  return { orders, loading, refresh };
}
