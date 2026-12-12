import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OrderStatusRow } from "../OrderStatusRow";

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
  status: "pending" as const,
  paid_at: null,
  razorpay_payment_id: null,
  razorpay_signature: null,
};

const cancelledOrder = {
  ...paidOrder,
  status: "cancelled" as const,
  paid_at: null,
  razorpay_payment_id: null,
  razorpay_signature: null,
  created_at: "2026-05-15T10:00:00Z",
};

const formattedDate = new Date("2026-06-01T12:00:00Z").toLocaleString(
  "en-IN",
  { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
);

const pendingFormattedDate = new Date("2026-06-01T11:00:00Z").toLocaleString(
  "en-IN",
  { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
);

const cancelledFormattedDate = new Date("2026-05-15T10:00:00Z").toLocaleString(
  "en-IN",
  { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
);

describe("OrderStatusRow", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders nothing when order is null", () => {
    const { container } = render(<OrderStatusRow order={null} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders 'Payment Confirmed' for paid order", () => {
    render(<OrderStatusRow order={paidOrder} />);
    expect(screen.getByText("Payment Confirmed")).toBeInTheDocument();
    expect(screen.getByText(formattedDate, { exact: false })).toBeInTheDocument();
  });

  it("renders 'Payment not completed' for pending order", () => {
    render(<OrderStatusRow order={pendingOrder} />);
    expect(
      screen.getByText("Payment not completed"),
    ).toBeInTheDocument();
    expect(screen.getByText(pendingFormattedDate, { exact: false })).toBeInTheDocument();
  });

  it("shows 'Awaiting payment' for recent pending order", () => {
    const recentPending = {
      ...pendingOrder,
      created_at: new Date().toISOString(),
    };
    render(<OrderStatusRow order={recentPending} />);
    expect(screen.getByText(/awaiting payment/i)).toBeInTheDocument();
    const recentDate = new Date(recentPending.created_at).toLocaleString(
      "en-IN",
      { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
    );
    expect(screen.getByText(recentDate, { exact: false })).toBeInTheDocument();
  });

  it("shows amount and print size for paid order", () => {
    const { container } = render(<OrderStatusRow order={paidOrder} />);
    expect(container.textContent).toMatch(/₹123.45/);
    expect(screen.getByText(/12x18 inches/)).toBeInTheDocument();
    expect(container.textContent).toContain(formattedDate);
  });

  it("shows countdown timer with remaining time for recent pending order", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-06T12:00:00Z"));

    const fiveMinutesAgo = new Date("2026-06-06T11:55:00Z").toISOString();
    const order = { ...pendingOrder, created_at: fiveMinutesAgo };

    render(<OrderStatusRow order={order} />);

    expect(screen.getByText(/05:00/)).toBeInTheDocument();
  });

  it("formats countdown with MM:SS pattern", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-06T12:00:00Z"));

    const order = { ...pendingOrder, created_at: new Date("2026-06-06T12:00:00Z").toISOString() };

    render(<OrderStatusRow order={order} />);

    expect(screen.getByText(/10:00/)).toBeInTheDocument();
  });

  it("hides countdown when order is older than 10 minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-06T12:00:00Z"));

    const elevenMinutesAgo = new Date("2026-06-06T11:49:00Z").toISOString();
    const order = { ...pendingOrder, created_at: elevenMinutesAgo };

    render(<OrderStatusRow order={order} />);

    expect(screen.queryByText(/awaiting payment/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\d{2}:\d{2}/)).not.toBeInTheDocument();
  });

  it("shows Cancel Order for a pending order", () => {
    render(<OrderStatusRow order={pendingOrder} onCancel={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Cancel Order" })).toBeInTheDocument();
  });

  it("hides Cancel Order for a paid order", () => {
    render(<OrderStatusRow order={paidOrder} onCancel={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Cancel Order" })).not.toBeInTheDocument();
  });

  it("renders 'Order Cancelled' for cancelled order", () => {
    render(<OrderStatusRow order={cancelledOrder} />);
    expect(screen.getByText("Order Cancelled")).toBeInTheDocument();
    expect(screen.getByText(cancelledFormattedDate, { exact: false })).toBeInTheDocument();
  });

  it.each([
    ["printing", "Printing"],
    ["shipped", "Shipped"],
    ["delivered", "Delivered"],
    ["refunding", "Refund in progress"],
    ["refunded", "Refunded"],
  ] as const)("shows %s orders as '%s' with the paid date and no cancel", (status, label) => {
    render(<OrderStatusRow order={{ ...paidOrder, status }} onCancel={vi.fn()} />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText("Payment not completed")).not.toBeInTheDocument();
    expect(screen.getByText(formattedDate, { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel Order" })).not.toBeInTheDocument();
  });

  it("shows an expired order muted, without countdown or cancel", () => {
    const expiredOrder = { ...pendingOrder, status: "expired" as const, created_at: new Date().toISOString() };
    const { container } = render(<OrderStatusRow order={expiredOrder} onCancel={vi.fn()} />);
    expect(screen.getByText("Order Expired")).toBeInTheDocument();
    expect(container.querySelector(".text-muted-foreground\\/50")).toBeInTheDocument();
    expect(screen.queryByText(/awaiting payment/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel Order" })).not.toBeInTheDocument();
  });

  it("shows muted styling for cancelled order", () => {
    const { container } = render(<OrderStatusRow order={cancelledOrder} />);
    expect(container.querySelector(".text-muted-foreground\\/50")).toBeInTheDocument();
    expect(screen.queryByText(/awaiting payment/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\d{2}:\d{2}/)).not.toBeInTheDocument();
  });
});
