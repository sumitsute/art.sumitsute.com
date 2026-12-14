import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RefundRepository } from "../RefundRepository";

function fakeSupabase(result: { data: unknown; error: unknown }) {
  const calls: Array<[string, ...unknown[]]> = [];
  const chain: Record<string, unknown> = {};
  for (const method of ["from", "update", "eq"]) {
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
