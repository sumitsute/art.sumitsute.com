import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CancelOrderFlow } from "../CancelOrderFlow";
import type { OrderFlowContext } from "../../order-flow-context";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { IOrderValidator } from "@/lib/orders/contracts/IOrderValidator";
import { makeOrder } from "@/lib/orders/__tests__/order-fixtures";

const ADMIN = { name: "admin" } as unknown as SupabaseClient;
const BUYER = { name: "buyer" } as unknown as SupabaseClient;

function setup() {
  const order = makeOrder();
  const repo = {
    findById: vi.fn().mockResolvedValue({ data: order, error: null }),
    updateToCancelled: vi.fn().mockResolvedValue({ data: { ...order, status: "cancelled" }, error: null }),
    insertEvent: vi.fn().mockResolvedValue({ data: {}, error: null }),
  };
  const notifier = {
    notifyOrderCancelled: vi.fn().mockResolvedValue(undefined),
    notifyEventWriteFailed: vi.fn().mockResolvedValue(undefined),
  };
  const validator = {
    validateCancelOrderRequest: vi.fn().mockReturnValue({ valid: true, value: { orderId: order.id } }),
  };
  const ctx: OrderFlowContext = {
    user: { id: "user-1", accessToken: "jwt" },
    getServerSupabase: vi.fn().mockResolvedValue(BUYER),
    getAdminSupabase: vi.fn().mockReturnValue(ADMIN),
  };
  const flow = new CancelOrderFlow({
    orderRepo: repo as unknown as IOrderRepository,
    orderNotifier: notifier as unknown as IOrderNotifier,
    validator: validator as unknown as IOrderValidator,
  });
  const run = async () => {
    const res = await flow.execute(new Request("http://localhost/api", { method: "POST", body: "{}" }), ctx);
    return { status: res.status, body: await res.json() };
  };
  return { repo, notifier, run };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CancelOrderFlow: the order history", () => {
  it("waits for the order.cancelled event before answering", async () => {
    const t = setup();
    let written = false;
    t.repo.insertEvent.mockImplementationOnce(async () => {
      await Promise.resolve();
      written = true;
      return { data: {}, error: null };
    });

    const { status } = await t.run();

    expect(status).toBe(200);
    expect(written).toBe(true);
    expect(t.repo.insertEvent).toHaveBeenCalledWith(ADMIN, {
      order_id: "ord-1",
      event: "order.cancelled",
      metadata: { reason: "user_requested", from: "pending", to: "cancelled", actor: "buyer" },
    });
  });

  it("still cancels for the buyer, and alerts the owner, when the event write fails", async () => {
    const t = setup();
    t.repo.insertEvent.mockResolvedValueOnce({ data: null, error: { message: "insert failed" } });

    const { status, body } = await t.run();

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(t.notifier.notifyEventWriteFailed).toHaveBeenCalledWith(
      expect.objectContaining({ order_id: "ord-1", event: "order.cancelled" }),
    );
  });
});
