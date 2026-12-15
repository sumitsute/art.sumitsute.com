import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RefundService, type StartRefundRequest } from "../RefundService";
import type { IRefundRepository } from "../contracts";
import type { RefundRow } from "../types";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import { makeOrder } from "@/lib/orders/__tests__/order-fixtures";
import { RazorpayApiError } from "@/lib/orders/payment-gateway";

const DB = {} as SupabaseClient;

const request: StartRefundRequest = {
  fromStatuses: ["cancelled", "expired"],
  requestedBy: "system",
  reason: "Late payment on a cancelled order",
  paymentId: "pay_1",
  amountPaise: 100,
  currency: "INR",
};

function makeRefund(overrides: Partial<RefundRow> = {}): RefundRow {
  return {
    id: "ref-1",
    order_id: "ord-1",
    requested_by: "system",
    status: "approved",
    reason: request.reason,
    admin_note: null,
    amount_paise: 100,
    currency: "INR",
    razorpay_payment_id: "pay_1",
    razorpay_refund_id: null,
    failure_reason: null,
    created_at: "2026-12-14T00:00:00Z",
    decided_at: "2026-12-14T00:00:00Z",
    processed_at: null,
    updated_at: "2026-12-14T00:00:00Z",
    ...overrides,
  };
}

function setup() {
  const refundRepo = {
    startRefund: vi.fn().mockResolvedValue({ data: makeRefund(), error: null }),
    markSubmitted: vi.fn().mockResolvedValue({ error: null }),
    markFailed: vi.fn().mockResolvedValue({ error: null }),
  };
  const orderRepo = { insertEvent: vi.fn().mockResolvedValue({ data: {}, error: null }) };
  const gateway = {
    refundPayment: vi.fn().mockResolvedValue({ id: "rfnd_1", status: "pending", refund: { id: "rfnd_1", status: "pending" } }),
  };
  const notifier = {
    notifyRefundStarted: vi.fn(),
    notifyRefundFailed: vi.fn(),
    notifyOrderError: vi.fn(),
    notifyEventWriteFailed: vi.fn(),
  };
  const service = new RefundService({
    refundRepo: refundRepo as unknown as IRefundRepository,
    orderRepo,
    paymentGateway: gateway,
    orderNotifier: notifier as unknown as IOrderNotifier,
  });
  const events = () => orderRepo.insertEvent.mock.calls.map(([, input]) => input);
  return { service, refundRepo, orderRepo, gateway, notifier, events };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RefundService.start", () => {
  it("claims the order, asks Razorpay to refund it, records it and tells the owner", async () => {
    const t = setup();
    const order = makeOrder({ status: "cancelled" });

    const outcome = await t.service.start(DB, order, request, "webhook");

    expect(outcome).toMatchObject({ kind: "started", razorpayRefundId: "rfnd_1" });
    expect(t.refundRepo.startRefund).toHaveBeenCalledWith(DB, { ...request, orderId: order.id });
    expect(t.gateway.refundPayment).toHaveBeenCalledWith({
      paymentId: "pay_1",
      amountPaise: 100,
      receipt: "ref-1",
      notes: { order_id: order.id, refund_id: "ref-1", reason: request.reason },
    });
    expect(t.refundRepo.markSubmitted).toHaveBeenCalledWith(DB, "ref-1", "rfnd_1");
    expect(t.events()).toEqual([
      expect.objectContaining({
        event: "order.refunding",
        metadata: expect.objectContaining({ from: "cancelled", to: "refunding", actor: "system", refund_id: "ref-1" }),
      }),
      expect.objectContaining({
        event: "refund.submitted",
        metadata: expect.objectContaining({ razorpay_refund_id: "rfnd_1" }),
      }),
    ]);
    expect(t.notifier.notifyRefundStarted).toHaveBeenCalledWith(order, expect.objectContaining({ id: "ref-1" }), "rfnd_1");
  });

  it("does nothing more when another request claimed the order first", async () => {
    const t = setup();
    t.refundRepo.startRefund.mockResolvedValueOnce({ data: null, error: null });

    const outcome = await t.service.start(DB, makeOrder({ status: "cancelled" }), request, "webhook");

    expect(outcome).toEqual({ kind: "already_claimed" });
    expect(t.gateway.refundPayment).not.toHaveBeenCalled();
    expect(t.events()).toEqual([]);
    expect(t.notifier.notifyOrderError).not.toHaveBeenCalled();
  });

  it("reports a failed claim without calling Razorpay, so the caller can retry", async () => {
    const t = setup();
    t.refundRepo.startRefund.mockResolvedValueOnce({ data: null, error: { message: "db down" } });

    const outcome = await t.service.start(DB, makeOrder({ status: "cancelled" }), request, "webhook");

    expect(outcome).toMatchObject({ kind: "claim_failed" });
    expect(t.gateway.refundPayment).not.toHaveBeenCalled();
    expect(t.notifier.notifyOrderError).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ord-1" }),
      "Could not start the refund (Late payment on a cancelled order): db down. Nothing was refunded yet.",
      { razorpayPaymentId: "pay_1" },
    );
  });

  it("tells the owner when the refund went through but its Razorpay id wasn't saved", async () => {
    const t = setup();
    t.refundRepo.markSubmitted.mockResolvedValueOnce({ error: { message: "timeout" } });

    const outcome = await t.service.start(DB, makeOrder({ status: "cancelled" }), request, "webhook");

    expect(outcome.kind).toBe("started");
    expect(t.notifier.notifyOrderError).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ord-1" }),
      "Refund rfnd_1 went through, but saving it on refund row ref-1 failed: timeout",
      { razorpayPaymentId: "pay_1" },
    );
  });

  it("marks the refund failed and tells the owner to refund by hand when Razorpay refuses", async () => {
    const t = setup();
    t.gateway.refundPayment.mockRejectedValueOnce(new Error("Razorpay refund error: insufficient balance"));
    const order = makeOrder({ status: "expired" });

    const outcome = await t.service.start(DB, order, request, "webhook");

    expect(outcome).toMatchObject({ kind: "refund_call_failed", failureReason: "Razorpay refund error: insufficient balance" });
    expect(t.refundRepo.markFailed).toHaveBeenCalledWith(DB, "ref-1", "Razorpay refund error: insufficient balance");
    expect(t.refundRepo.markSubmitted).not.toHaveBeenCalled();
    expect(t.events().map((e) => e.event)).toEqual(["order.refunding", "refund.call_failed"]);
    expect(t.notifier.notifyRefundFailed).toHaveBeenCalledWith(order, expect.objectContaining({ id: "ref-1" }), expect.any(String));
    expect(t.notifier.notifyRefundStarted).not.toHaveBeenCalled();
  });

  it("stores Razorpay's copy of the refund on the refund.submitted event", async () => {
    const t = setup();

    await t.service.start(DB, makeOrder({ status: "cancelled" }), request, "webhook");

    expect(t.events().find((e) => e.event === "refund.submitted")?.metadata).toMatchObject({
      razorpay_refund_id: "rfnd_1",
      razorpay_refund: { id: "rfnd_1", status: "pending" },
    });
  });

  it("stores Razorpay's error fields on the refund.call_failed event", async () => {
    const t = setup();
    const details = { statusCode: 400, code: "BAD_REQUEST_ERROR", description: "Payment too old", step: "refund" };
    t.gateway.refundPayment.mockRejectedValueOnce(new RazorpayApiError("Razorpay refund error", details));

    await t.service.start(DB, makeOrder({ status: "expired" }), request, "webhook");

    expect(t.events().find((e) => e.event === "refund.call_failed")?.metadata).toMatchObject({
      failure_reason: "Razorpay refund error: BAD_REQUEST_ERROR: Payment too old",
      razorpay_error: details,
    });
  });

  it("still refunds, and alerts the owner, when an event write fails", async () => {
    const t = setup();
    t.orderRepo.insertEvent.mockResolvedValueOnce({ data: null, error: { message: "insert failed" } });

    const outcome = await t.service.start(DB, makeOrder({ status: "cancelled" }), request, "webhook");

    expect(outcome.kind).toBe("started");
    expect(t.notifier.notifyEventWriteFailed).toHaveBeenCalledWith(expect.objectContaining({ event: "order.refunding" }));
  });
});
