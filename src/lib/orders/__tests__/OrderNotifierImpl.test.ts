import { describe, expect, it, vi } from "vitest";
import { OrderNotifierImpl } from "../OrderNotifierImpl";
import type { TelegramNotifier } from "@/lib/notifications/types";
import { makeOrder } from "./order-fixtures";

function setup() {
  const tasks: Array<{ label: string; task: () => Promise<unknown> }> = [];
  const ownerEmail = vi.fn().mockResolvedValue(undefined);
  const buyerEmail = vi.fn().mockResolvedValue(undefined);
  const telegram = { notifyOrder: vi.fn().mockResolvedValue(undefined) };
  const notifier = new OrderNotifierImpl(
    ownerEmail,
    buyerEmail,
    telegram as unknown as TelegramNotifier,
    (label, task) => tasks.push({ label, task }),
  );
  /** Runs what was handed to the background, as the platform does after the response. */
  const runScheduled = () => Promise.all(tasks.splice(0).map(({ task }) => task()));
  return { notifier, tasks, ownerEmail, buyerEmail, telegram, runScheduled };
}

describe("OrderNotifierImpl", () => {
  it("hands the paid emails and Telegram message to the background as separate tasks", async () => {
    const t = setup();
    const order = makeOrder({ status: "paid" });

    t.notifier.notifyPaymentVerified(order);

    expect(t.tasks.map(({ label }) => label)).toEqual([
      "Owner order email",
      "Buyer order email",
      "Order Telegram message (payment_verified)",
    ]);
    expect(t.ownerEmail).not.toHaveBeenCalled();
    expect(t.telegram.notifyOrder).not.toHaveBeenCalled();

    await t.runScheduled();

    expect(t.ownerEmail).toHaveBeenCalledWith(order);
    expect(t.buyerEmail).toHaveBeenCalledWith(order);
    expect(t.telegram.notifyOrder).toHaveBeenCalledWith(
      expect.objectContaining({ status: "payment_verified" }),
    );
  });

  it.each([
    ["notifyOrderCreated", (n: OrderNotifierImpl) => n.notifyOrderCreated(makeOrder(), "order_9"), { status: "order_created", razorpayOrderId: "order_9" }],
    ["notifyOrderCancelled", (n: OrderNotifierImpl) => n.notifyOrderCancelled(makeOrder()), { status: "order_cancelled" }],
    ["notifyAlreadyPaid", (n: OrderNotifierImpl) => n.notifyAlreadyPaid(makeOrder(), "order_9"), { status: "already_paid", razorpayOrderId: "order_9" }],
    [
      "notifyOrderError",
      (n: OrderNotifierImpl) => n.notifyOrderError(makeOrder(), "Payment failed: Declined", { razorpayPaymentId: "pay_9" }),
      { status: "error", errorMessage: "Payment failed: Declined", razorpayPaymentId: "pay_9" },
    ],
    [
      "notifyRefundStarted",
      (n: OrderNotifierImpl) =>
        n.notifyRefundStarted(makeOrder(), { reason: "Late payment", amount_paise: 100, razorpay_payment_id: "pay_9" } as never, "rfnd_9"),
      { status: "refund_started", note: "Late payment · refund rfnd_9 · ₹1.00", razorpayPaymentId: "pay_9" },
    ],
    [
      "notifyRefundFailed",
      (n: OrderNotifierImpl) =>
        n.notifyRefundFailed(makeOrder(), { reason: "Late payment", razorpay_payment_id: "pay_9" } as never, "refused"),
      { status: "error", errorMessage: "Refund failed (Late payment): refused. Check Razorpay for an existing refund on pay_9 before refunding by hand." },
    ],
    [
      "notifyRefundProcessed",
      (n: OrderNotifierImpl) =>
        n.notifyRefundProcessed(
          makeOrder(),
          { reason: "Late payment", razorpay_payment_id: "pay_9" } as never,
          {
            id: "rfnd_9",
            payment_id: "pay_9",
            status: "processed",
            amount_paise: 100,
            speed_processed: "normal",
            acquirer_data: { arn: "7483" },
          } as never,
        ),
      {
        status: "refund_processed",
        note: "Late payment · rfnd_9 · ₹1.00 · processed · speed normal · arn 7483",
        razorpayPaymentId: "pay_9",
      },
    ],
    [
      "notifyRefundNeedsCheck",
      (n: OrderNotifierImpl) =>
        n.notifyRefundNeedsCheck(
          makeOrder(),
          { id: "rfnd_9", payment_id: "pay_9", status: "processed", amount_paise: 50, acquirer_data: {} } as never,
          "Refund not started by this site",
        ),
      {
        status: "refund_needs_check",
        note: "Refund not started by this site · rfnd_9 · ₹0.50 · processed",
        razorpayPaymentId: "pay_9",
      },
    ],
    ["notifyWebhookError", (n: OrderNotifierImpl) => n.notifyWebhookError("boom", "order_9"), { status: "error", errorMessage: "boom", razorpayOrderId: "order_9" }],
    [
      "notifyEventWriteFailed",
      (n: OrderNotifierImpl) => n.notifyEventWriteFailed({ order_id: "ord-1", event: "order.paid" }),
      { status: "error", errorMessage: "Order history write failed: order.paid for order ord-1" },
    ],
  ] as const)("%s schedules one Telegram message", async (_name, call, expected) => {
    const t = setup();

    call(t.notifier);
    expect(t.tasks).toHaveLength(1);
    await t.runScheduled();

    expect(t.telegram.notifyOrder).toHaveBeenCalledWith(expect.objectContaining(expected));
    expect(t.ownerEmail).not.toHaveBeenCalled();
  });
});
