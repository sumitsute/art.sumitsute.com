import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OrderStatusList } from "../OrderStatusList";

const paidOrder = {
  id: "ord-001",
  user_id: "user-1",
  image_filename: "photo-1.jpg",
  image_src: "/images/photo-1.jpg",
  image_title: "Photo 1",
  amount_paise: 12345,
  currency: "INR",
  print_size: "12x18 inches",
  razorpay_order_id: "order_abc",
  razorpay_payment_id: "pay_abc",
  razorpay_signature: "sig_abc",
  shipping_name: "Test User",
  shipping_phone: "9876543210",
  shipping_email: "test@example.com",
  shipping_address: "123 Test St",
  shipping_city: "Mumbai",
  shipping_pincode: "400001",
  shipping_state: "Maharashtra",
  status: "paid" as const,
  paid_at: "2026-06-01T12:00:00Z",
  tracking_company: null,
  tracking_url: null,
  tracking_number: null,
  cancelled_at: null,
  created_at: "2026-06-01T11:00:00Z",
  updated_at: "2026-06-01T12:00:00Z",
};

const pendingOrder = {
  ...paidOrder,
  id: "ord-002",
  status: "pending" as const,
  paid_at: null,
  razorpay_payment_id: null,
  razorpay_signature: null,
};

const cancelledOrder = {
  ...paidOrder,
  id: "ord-003",
  status: "cancelled" as const,
  paid_at: null,
  razorpay_payment_id: null,
  razorpay_signature: null,
  created_at: "2026-05-15T10:00:00Z",
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("OrderStatusList", () => {
  it("renders nothing when orders array is empty", () => {
    const { container } = render(<OrderStatusList orders={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders single order", () => {
    render(<OrderStatusList orders={[paidOrder]} />);
    expect(screen.getByText("Payment Confirmed")).toBeInTheDocument();
  });

  it("renders multiple orders", () => {
    render(<OrderStatusList orders={[paidOrder, pendingOrder, cancelledOrder]} />);
    expect(screen.getByText("Payment Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Payment not completed")).toBeInTheDocument();
    expect(screen.getByText("Order Cancelled")).toBeInTheDocument();
  });

  it("renders mixed statuses with correct styling", () => {
    const { container } = render(<OrderStatusList orders={[paidOrder, cancelledOrder]} />);
    expect(screen.getByText("Payment Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Order Cancelled")).toBeInTheDocument();
    expect(container.querySelector(".text-muted-foreground\\/50")).toBeInTheDocument();
  });
});