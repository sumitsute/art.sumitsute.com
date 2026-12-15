import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RefundRepository } from "../RefundRepository";

function fakeSupabase(result: { data: unknown; error: unknown }) {
  const calls: Array<[string, ...unknown[]]> = [];
  const chain: Record<string, unknown> = {};
  for (const method of ["from", "select", "update", "eq", "in", "order", "limit", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  const rpc = vi.fn().mockResolvedValue(result);
  return { client: { ...chain, rpc } as unknown as SupabaseClient, calls, rpc };
}

const input = {
  orderId: "ord-1",
  fromStatuses: ["cancelled", "expired"] as const,
  requestedBy: "system" as const,
  reason: "Late payment",
  paymentId: "pay_1",
  amountPaise: 100,
  currency: "INR",
};

describe("RefundRepository.startRefund", () => {
  it("claims through start_refund() and returns the new row", async () => {
    const { client, rpc } = fakeSupabase({ data: [{ id: "ref-1" }], error: null });

    expect(await RefundRepository.startRefund(client, input)).toEqual({ data: { id: "ref-1" }, error: null });
    expect(rpc).toHaveBeenCalledWith("start_refund", {
      p_order_id: "ord-1",
      p_from_statuses: ["cancelled", "expired"],
      p_requested_by: "system",
      p_reason: "Late payment",
      p_payment_id: "pay_1",
      p_amount_paise: 100,
      p_currency: "INR",
    });
  });

  it("returns null when the order was already claimed", async () => {
    const { client } = fakeSupabase({ data: [], error: null });
    expect(await RefundRepository.startRefund(client, input)).toEqual({ data: null, error: null });
  });

  it("returns the error when the call fails", async () => {
    const { client } = fakeSupabase({ data: null, error: { message: "down" } });
    expect(await RefundRepository.startRefund(client, input)).toEqual({ data: null, error: { message: "down" } });
  });
});

describe("RefundRepository.markSubmitted and markFailed", () => {
  it("moves only an approved refund to processing, with Razorpay's id", async () => {
    const { client, calls } = fakeSupabase({ data: null, error: null });

    await RefundRepository.markSubmitted(client, "ref-1", "rfnd_1");

    expect(calls).toContainEqual(["from", "order_refunds"]);
    expect(calls).toContainEqual(["update", { status: "processing", razorpay_refund_id: "rfnd_1" }]);
    expect(calls).toContainEqual(["eq", "id", "ref-1"]);
    expect(calls).toContainEqual(["eq", "status", "approved"]);
  });

  it("moves only an approved refund to failed, with the reason", async () => {
    const { client, calls } = fakeSupabase({ data: null, error: null });

    await RefundRepository.markFailed(client, "ref-1", "refused");

    expect(calls).toContainEqual(["update", { status: "failed", failure_reason: "refused" }]);
    expect(calls).toContainEqual(["eq", "status", "approved"]);
  });
});

describe("RefundRepository lookups for the refund webhooks", () => {
  it("finds a row by our id", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "ref-1" }, error: null });

    expect(await RefundRepository.findById(client, "ref-1")).toEqual({ data: { id: "ref-1" }, error: null });
    expect(calls).toContainEqual(["eq", "id", "ref-1"]);
  });

  it("finds a row by Razorpay's refund id", async () => {
    const { client, calls } = fakeSupabase({ data: null, error: null });

    expect(await RefundRepository.findByRazorpayRefundId(client, "rfnd_1")).toEqual({ data: null, error: null });
    expect(calls).toContainEqual(["eq", "razorpay_refund_id", "rfnd_1"]);
  });

  it("finds the payment's newest live refund only", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "ref-1" }, error: null });

    await RefundRepository.findLiveByPaymentId(client, "pay_1");

    expect(calls).toContainEqual(["eq", "razorpay_payment_id", "pay_1"]);
    expect(calls).toContainEqual(["in", "status", ["requested", "approved", "processing", "processed"]]);
    expect(calls).toContainEqual(["order", "created_at", { ascending: false }]);
    expect(calls).toContainEqual(["limit", 1]);
  });

  it("returns the error when a lookup fails", async () => {
    const { client } = fakeSupabase({ data: null, error: { message: "down" } });
    expect(await RefundRepository.findById(client, "ref-1")).toEqual({ data: null, error: { message: "down" } });
  });
});

describe("RefundRepository.markProcessed and markFailedByRazorpay", () => {
  it("moves only an approved or processing row to processed, with the time and Razorpay's id", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "ref-1", status: "processed" }, error: null });

    const result = await RefundRepository.markProcessed(client, "ref-1", "rfnd_1");

    expect(result.data).toEqual({ id: "ref-1", status: "processed" });
    expect(calls).toContainEqual([
      "update",
      { status: "processed", processed_at: expect.any(String), razorpay_refund_id: "rfnd_1" },
    ]);
    expect(calls).toContainEqual(["eq", "id", "ref-1"]);
    expect(calls).toContainEqual(["in", "status", ["approved", "processing"]]);
  });

  it("moves only an approved or processing row to failed, with the reason and Razorpay's id", async () => {
    const { client, calls } = fakeSupabase({ data: null, error: null });

    const result = await RefundRepository.markFailedByRazorpay(client, "ref-1", "rfnd_1", "failed at bank");

    expect(result).toEqual({ data: null, error: null });
    expect(calls).toContainEqual([
      "update",
      { status: "failed", failure_reason: "failed at bank", razorpay_refund_id: "rfnd_1" },
    ]);
    expect(calls).toContainEqual(["in", "status", ["approved", "processing"]]);
  });
});
