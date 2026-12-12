import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { OrderRow } from "@/lib/orders";
import { OrderStatusSection } from "../OrderStatusSection";

afterEach(() => cleanup());

const order = {
  id: "ord-1",
  status: "paid",
  amount_paise: 99900,
  print_size: "12x18 inches",
  paid_at: "2026-06-01T12:00:00Z",
  created_at: "2026-06-01T11:00:00Z",
  fulfillment_status: null,
  tracking_number: null,
} as unknown as OrderRow;

describe("OrderStatusSection", () => {
  it("shows the skeleton, not existing orders, while loading", () => {
    render(<OrderStatusSection orders={[order]} loading />);
    expect(screen.queryByText("Payment Confirmed")).not.toBeInTheDocument();
    expect(document.querySelector(".animate-pulse")).not.toBeNull();
  });

  it("shows orders once loaded", () => {
    render(<OrderStatusSection orders={[order]} loading={false} />);
    expect(screen.getByText("Payment Confirmed")).toBeInTheDocument();
  });

  it("renders nothing when loaded with no orders", () => {
    const { container } = render(<OrderStatusSection orders={[]} loading={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});
