import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PaymentCapturedHandler } from "../PaymentCapturedHandler";
import { OrderPaidHandler } from "../OrderPaidHandler";
import { PaymentFailedHandler } from "../PaymentFailedHandler";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { WebhookPayload } from "../../WebhookEventHandlerRegistry";
import { makeOrder } from "@/lib/orders/__tests__/order-fixtures";
import type { OrderRow } from "@/lib/orders/types";

const DB = {} as SupabaseClient;
const WEBHOOK_ID = "evt_123";
const WRITE_FAILED = { data: null, error: { message: "insert failed" } };

const capturedPayload: WebhookPayload = {
  event: "payment.captured",
  payload: { payment: { entity: { id: "pay_1", order_id: "order_1", amount: 100, currency: "INR" } } },
};

function deps(order: OrderRow | null) {
  const repo = {
    findByRazorpayOrderId: vi.fn().mockResolvedValue(order),
    updateToPaid: vi.fn().mockResolvedValue({
      data: order && { ...order, status: "paid" },
      error: null,
      raceRecovered: false,
    }),
    insertEvent: vi.fn().mockResolvedValue({ data: {}, error: null }),
  };
  const notifier = {
    notifyPaymentVerified: vi.fn(),
    notifyAlreadyPaid: vi.fn(),
    notifyOrderError: vi.fn(),
    notifyWebhookError: vi.fn(),
    notifyEventWriteFailed: vi.fn(),
  };
  const refunds = { start: vi.fn().mockResolvedValue({ kind: "started", refund: {}, razorpayRefundId: "rfnd_1" }) };
  return {
    repo,
    notifier,
    refunds,
    asRepo: repo as unknown as IOrderRepository,
    asNotifier: notifier as unknown as IOrderNotifier,
  };
}

const webhookEvent = (d: ReturnType<typeof deps>) =>
  d.repo.insertEvent.mock.calls.map(([, input]) => input);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PaymentCapturedHandler", () => {
  const run = (d: ReturnType<typeof deps>) =>
    new PaymentCapturedHandler(d.asRepo, d.asNotifier, d.refunds).handle(DB, capturedPayload, WEBHOOK_ID);

  it("marks paid, records the webhook ID, sends the paid emails and answers 200", async () => {
    const d = deps(makeOrder());
    const res = await run(d);

    expect(res.status).toBe(200);
    expect(webhookEvent(d)).toEqual([
      expect.objectContaining({
        event: "webhook.received",
        metadata: expect.objectContaining({ webhook_event_id: WEBHOOK_ID }),
      }),
    ]);
    expect(d.notifier.notifyPaymentVerified).toHaveBeenCalledTimes(1);
  });

  it("still sends the paid emails once, then answers 500 when the record fails", async () => {
    const d = deps(makeOrder());
    d.repo.insertEvent.mockResolvedValueOnce(WRITE_FAILED);

    const res = await run(d);

    expect(res.status).toBe(500);
    expect(d.notifier.notifyPaymentVerified).toHaveBeenCalledTimes(1);
    expect(d.notifier.notifyEventWriteFailed).toHaveBeenCalledTimes(1);
  });

  it("fails, then on Razorpay's retry records it, with the paid emails sent once in total", async () => {
    const d = deps(null);
    let current = makeOrder();
    d.repo.findByRazorpayOrderId.mockImplementation(async () => current);
    d.repo.updateToPaid.mockImplementation(async () => {
      current = { ...current, status: "paid" };
      return { data: current, error: null, raceRecovered: false };
    });
    d.repo.insertEvent.mockResolvedValueOnce(WRITE_FAILED);

    const first = await run(d);
    const retry = await run(d);

    expect(first.status).toBe(500);
    expect(retry.status).toBe(200);
    expect(d.repo.updateToPaid).toHaveBeenCalledTimes(1);
    expect(d.notifier.notifyPaymentVerified).toHaveBeenCalledTimes(1);
    expect(webhookEvent(d)).toEqual([
      expect.objectContaining({ metadata: expect.objectContaining({ webhook_event_id: WEBHOOK_ID }) }),
      expect.objectContaining({ metadata: expect.objectContaining({ webhook_event_id: WEBHOOK_ID }) }),
    ]);
  });

  it("on Razorpay's retry, finds the order paid and only records it", async () => {
    const d = deps(makeOrder({ status: "paid" }));
    const res = await run(d);

    expect(res.status).toBe(200);
    expect(d.repo.updateToPaid).not.toHaveBeenCalled();
    expect(d.notifier.notifyPaymentVerified).not.toHaveBeenCalled();
    expect(d.notifier.notifyAlreadyPaid).toHaveBeenCalledWith(expect.objectContaining({ status: "paid" }), "order_1");
    expect(webhookEvent(d)).toHaveLength(1);
  });

  it("tells the owner about a payment for an unknown order and answers 200", async () => {
    const d = deps(null);
    const res = await run(d);

    expect(res.status).toBe(200);
    expect(d.notifier.notifyWebhookError).toHaveBeenCalledWith(
      "order_not_found for razorpay_order_id order_1",
      "order_1",
    );
  });

  it("answers 500 with no Telegram message when an already-paid record fails", async () => {
    const d = deps(makeOrder({ status: "paid" }));
    d.repo.insertEvent.mockResolvedValueOnce(WRITE_FAILED);

    const res = await run(d);

    expect(res.status).toBe(500);
    expect(d.notifier.notifyAlreadyPaid).not.toHaveBeenCalled();
  });

  it("answers 500 when the record fails after a race already marked it paid", async () => {
    const d = deps(makeOrder());
    d.repo.updateToPaid.mockResolvedValueOnce({ data: makeOrder({ status: "paid" }), error: null, raceRecovered: true });
    d.repo.insertEvent.mockResolvedValueOnce(WRITE_FAILED);

    const res = await run(d);

    expect(res.status).toBe(500);
    expect(d.notifier.notifyPaymentVerified).not.toHaveBeenCalled();
    expect(d.notifier.notifyAlreadyPaid).not.toHaveBeenCalled();
  });

  it("records a failed update without the webhook ID, so the retry isn't a duplicate", async () => {
    const d = deps(makeOrder());
    d.repo.updateToPaid.mockResolvedValueOnce({ data: null, error: { message: "trigger refused" } });

    const res = await run(d);

    expect(res.status).toBe(500);
    const [event] = webhookEvent(d);
    expect(event.metadata).not.toHaveProperty("webhook_event_id");
    expect(event.metadata).toMatchObject({ outcome: "update_failed" });
    expect(d.notifier.notifyOrderError).toHaveBeenCalledWith(
      expect.objectContaining({ id: event.order_id }),
      expect.stringContaining("DB update failed"),
      { razorpayOrderId: "order_1" },
    );
  });
});

describe("PaymentCapturedHandler: late payments", () => {
  const run = (d: ReturnType<typeof deps>) =>
    new PaymentCapturedHandler(d.asRepo, d.asNotifier, d.refunds).handle(DB, capturedPayload, WEBHOOK_ID);

  it.each(["cancelled", "expired"] as const)(
    "refunds a payment that lands on a %s order, records the webhook and answers 200",
    async (status) => {
      const d = deps(makeOrder({ status }));
      const res = await run(d);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "refund_started" });
      expect(d.repo.updateToPaid).not.toHaveBeenCalled();
      expect(d.refunds.start).toHaveBeenCalledWith(
        DB,
        expect.objectContaining({ status }),
        {
          fromStatuses: ["cancelled", "expired"],
          requestedBy: "system",
          reason: `Late payment on a ${status} order`,
          paymentId: "pay_1",
          amountPaise: 100,
          currency: "INR",
        },
        "webhook",
      );
      expect(webhookEvent(d)).toEqual([
        expect.objectContaining({
          event: "webhook.received",
          metadata: expect.objectContaining({ webhook_event_id: WEBHOOK_ID }),
        }),
      ]);
      expect(d.notifier.notifyPaymentVerified).not.toHaveBeenCalled();
    },
  );

  it("answers 500 so Razorpay retries when the refund claim failed", async () => {
    const d = deps(makeOrder({ status: "cancelled" }));
    d.refunds.start.mockResolvedValueOnce({ kind: "claim_failed", error: { message: "db down" } });

    const res = await run(d);

    expect(res.status).toBe(500);
    expect(webhookEvent(d)).toEqual([]);
  });

  it("answers 200 when another request already claimed the refund", async () => {
    const d = deps(makeOrder({ status: "cancelled" }));
    d.refunds.start.mockResolvedValueOnce({ kind: "already_claimed" });

    const res = await run(d);

    expect(await res.json()).toEqual({ status: "refund_in_progress" });
  });

  it("answers 200 when Razorpay refused the refund, since the owner was told to do it by hand", async () => {
    const d = deps(makeOrder({ status: "expired" }));
    d.refunds.start.mockResolvedValueOnce({ kind: "refund_call_failed", refund: {}, failureReason: "x" });

    const res = await run(d);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "refund_needs_owner" });
  });

  it("refunds when the order was cancelled between reading it and marking it paid", async () => {
    const d = deps(makeOrder());
    d.repo.updateToPaid.mockResolvedValueOnce({ data: null, error: { code: "PGRST116" } });
    d.repo.findByRazorpayOrderId
      .mockResolvedValueOnce(makeOrder())
      .mockResolvedValueOnce(makeOrder({ status: "cancelled" }));

    const res = await run(d);

    expect(await res.json()).toEqual({ status: "refund_started" });
    expect(d.refunds.start).toHaveBeenCalledTimes(1);
    expect(d.notifier.notifyOrderError).not.toHaveBeenCalled();
  });

  it.each(["refunding", "refunded"] as const)("only records a retry for a %s order", async (status) => {
    const d = deps(makeOrder({ status }));
    const res = await run(d);

    expect(await res.json()).toEqual({ status: "refund_in_progress" });
    expect(d.refunds.start).not.toHaveBeenCalled();
    expect(d.notifier.notifyAlreadyPaid).not.toHaveBeenCalled();
    expect(webhookEvent(d)).toHaveLength(1);
  });

  it.each(["printing", "shipped", "delivered"] as const)("treats a %s order as already paid", async (status) => {
    const d = deps(makeOrder({ status }));
    const res = await run(d);

    expect(await res.json()).toEqual({ status: "already_paid" });
    expect(d.repo.updateToPaid).not.toHaveBeenCalled();
    expect(d.notifier.notifyAlreadyPaid).toHaveBeenCalledTimes(1);
  });
});

describe("OrderPaidHandler", () => {
  const payload: WebhookPayload = { event: "order.paid", payload: { order: { entity: { id: "order_1" } } } };
  const run = (d: ReturnType<typeof deps>) => new OrderPaidHandler(d.asRepo, d.asNotifier).handle(DB, payload, WEBHOOK_ID);

  it("records order.paid and answers 200", async () => {
    const d = deps(makeOrder());
    expect((await run(d)).status).toBe(200);
    expect(webhookEvent(d)[0]).toMatchObject({ event: "order.paid" });
  });

  it("answers 500 when the record fails, so Razorpay retries", async () => {
    const d = deps(makeOrder());
    d.repo.insertEvent.mockResolvedValueOnce(WRITE_FAILED);
    expect((await run(d)).status).toBe(500);
    expect(d.notifier.notifyEventWriteFailed).toHaveBeenCalledWith(expect.objectContaining({ event: "order.paid" }));
  });
});

describe("PaymentFailedHandler", () => {
  const payload: WebhookPayload = {
    event: "payment.failed",
    payload: { payment: { entity: { id: "pay_1", order_id: "order_1", error_code: "BAD", error_description: "Declined" } } },
  };
  const run = (d: ReturnType<typeof deps>) => new PaymentFailedHandler(d.asRepo, d.asNotifier).handle(DB, payload, WEBHOOK_ID);

  it("records payment.failed, alerts the owner once and answers 200", async () => {
    const d = deps(makeOrder());
    expect((await run(d)).status).toBe(200);
    expect(webhookEvent(d)[0]).toMatchObject({ event: "payment.failed" });
    expect(d.notifier.notifyOrderError).toHaveBeenCalledTimes(1);
    expect(d.notifier.notifyOrderError).toHaveBeenCalledWith(
      expect.objectContaining({ razorpay_order_id: expect.any(String) }),
      "Payment failed: Declined",
      { razorpayOrderId: "order_1", razorpayPaymentId: "pay_1" },
    );
  });

  it("answers 500 before alerting when the record fails, so the retry alerts once", async () => {
    const d = deps(makeOrder());
    d.repo.insertEvent.mockResolvedValueOnce(WRITE_FAILED);

    expect((await run(d)).status).toBe(500);
    expect(d.notifier.notifyOrderError).not.toHaveBeenCalled();
    expect(d.notifier.notifyEventWriteFailed).toHaveBeenCalledWith(expect.objectContaining({ event: "payment.failed" }));
  });
});
