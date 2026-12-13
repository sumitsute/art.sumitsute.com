import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CreateOrderFlow } from "../CreateOrderFlow";
import type { OrderFlowContext } from "../../order-flow-context";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { IOrderValidator, CreateOrderRequest } from "@/lib/orders/contracts/IOrderValidator";
import type { PaymentGateway } from "@/lib/orders/payment-gateway";
import { ORDER_AMOUNT_PAISE, ORDER_CURRENCY } from "@/lib/orders/constants";
import type { InsertEventInput, OrderRow } from "@/lib/orders/types";
import { NOW, makeOrder, minutesAgo, testShipping } from "@/lib/orders/__tests__/order-fixtures";

const ADMIN = { name: "admin" } as unknown as SupabaseClient;
const BUYER = { name: "buyer" } as unknown as SupabaseClient;

const request: CreateOrderRequest = {
  imageFilename: "photo.webp",
  imageSrc: "/photo.webp",
  imageTitle: "Photo",
  shipping: testShipping,
};

const openOrder = (overrides: Partial<OrderRow> = {}) =>
  makeOrder({ id: "old-1", razorpay_order_id: "order_old_1", ...overrides });

function setup(open: OrderRow[] = []) {
  const repo = {
    findPendingByUserAndImage: vi.fn().mockResolvedValue({ data: open, error: null }),
    cancelPendingByIds: vi.fn().mockImplementation(async (_s, _u, ids: readonly string[]) => ({
      data: open.filter((o) => ids.includes(o.id)),
      error: null,
    })),
    insertPending: vi.fn().mockResolvedValue({ data: { id: "new-1" }, error: null }),
    insertEvent: vi.fn().mockResolvedValue({ data: {}, error: null }),
  };
  const gateway = { createOrder: vi.fn().mockResolvedValue({ id: "order_new_1" }) };
  const notifier = {
    notifyOrderCreated: vi.fn().mockResolvedValue(undefined),
    notifyEventWriteFailed: vi.fn().mockResolvedValue(undefined),
  };
  const validator = {
    validateCreateOrderRequest: vi.fn().mockReturnValue({ valid: true, value: request }),
  };
  const ctx: OrderFlowContext = {
    user: { id: "user-1", accessToken: "jwt" },
    getServerSupabase: vi.fn().mockResolvedValue(BUYER),
    getAdminSupabase: vi.fn().mockReturnValue(ADMIN),
  };
  const flow = new CreateOrderFlow({
    orderRepo: repo as unknown as IOrderRepository,
    paymentGateway: gateway as unknown as PaymentGateway,
    orderNotifier: notifier as unknown as IOrderNotifier,
    validator: validator as unknown as IOrderValidator,
  });
  const run = async () => {
    const res = await flow.execute(
      new Request("http://localhost/api", { method: "POST", body: JSON.stringify({}) }),
      ctx,
    );
    return { status: res.status, body: await res.json() };
  };
  const events = (): InsertEventInput[] => repo.insertEvent.mock.calls.map(([, input]) => input);
  const cancelEvents = () => events().filter((e) => e.event === "order.cancelled");
  return { repo, gateway, notifier, ctx, run, events, cancelEvents };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("CreateOrderFlow: reuse an open order", () => {
  it("reopens checkout on a matching order under 20 minutes old", async () => {
    const t = setup([openOrder()]);
    const { status, body } = await t.run();

    expect(status).toBe(200);
    expect(body).toEqual({
      success: true,
      reused: true,
      order_db_id: "old-1",
      razorpay_order_id: "order_old_1",
      razorpay_key_id: expect.any(String),
      amount_paise: ORDER_AMOUNT_PAISE,
      currency: ORDER_CURRENCY,
      image_title: "Photo",
    });
  });

  it("creates nothing new and sends no 'new order' message when reusing", async () => {
    const t = setup([openOrder()]);
    await t.run();

    expect(t.gateway.createOrder).not.toHaveBeenCalled();
    expect(t.repo.insertPending).not.toHaveBeenCalled();
    expect(t.notifier.notifyOrderCreated).not.toHaveBeenCalled();
  });

  it("logs order.checkout_reopened on the reused order", async () => {
    const t = setup([openOrder()]);
    await t.run();

    expect(t.events()).toEqual([
      {
        order_id: "old-1",
        event: "order.checkout_reopened",
        metadata: {
          razorpay_order_id: "order_old_1",
          image_filename: "photo.webp",
          order_age_seconds: 300,
          replaces: [],
        },
      },
    ]);
  });

  it("cancels the buyer's other open orders when reusing one", async () => {
    const t = setup([
      openOrder({ id: "keep", created_at: minutesAgo(5) }),
      openOrder({ id: "other-address", shipping_city: "Mumbai", created_at: minutesAgo(8) }),
      openOrder({ id: "too-old", created_at: minutesAgo(90) }),
    ]);
    const { body } = await t.run();

    expect(body.order_db_id).toBe("keep");
    expect(t.repo.cancelPendingByIds).toHaveBeenCalledWith(ADMIN, "user-1", ["other-address", "too-old"]);
    expect(t.cancelEvents().map((e) => [e.order_id, e.metadata?.replaced_by])).toEqual([
      ["other-address", "keep"],
      ["too-old", "keep"],
    ]);
  });

  it("doesn't reopen an order 20 minutes old or more", async () => {
    const t = setup([openOrder({ created_at: minutesAgo(25) })]);
    const { body } = await t.run();

    expect(body).toMatchObject({ reused: false, order_db_id: "new-1" });
  });
});

describe("CreateOrderFlow: replace open orders", () => {
  it("creates a new order when the address changed, then cancels the old one", async () => {
    const t = setup([openOrder({ shipping_pincode: "999999" })]);
    const { status, body } = await t.run();

    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, reused: false, order_db_id: "new-1", razorpay_order_id: "order_new_1" });
    expect(t.gateway.createOrder).toHaveBeenCalledTimes(1);
    expect(t.repo.cancelPendingByIds).toHaveBeenCalledWith(ADMIN, "user-1", ["old-1"]);

    const insertOrder = t.repo.insertPending.mock.invocationCallOrder[0];
    const cancelOrder = t.repo.cancelPendingByIds.mock.invocationCallOrder[0];
    expect(insertOrder).toBeLessThan(cancelOrder);
  });

  it("cancels every open order for the image: the pile-up case", async () => {
    const pile = Array.from({ length: 24 }, (_, i) =>
      openOrder({ id: `old-${i}`, created_at: minutesAgo(60 + i) }),
    );
    const t = setup(pile);
    await t.run();

    expect(t.repo.cancelPendingByIds).toHaveBeenCalledWith(ADMIN, "user-1", pile.map((o) => o.id));
    expect(t.cancelEvents()).toHaveLength(24);
    expect(t.cancelEvents()[0].metadata).toEqual({
      reason: "replaced",
      replaced_by: "new-1",
      from: "pending",
      to: "cancelled",
      actor: "buyer",
    });
  });

  it("logs order.created with what it replaces", async () => {
    const t = setup([openOrder({ shipping_city: "Mumbai" })]);
    await t.run();

    const created = t.events().find((e) => e.event === "order.created");
    expect(created).toMatchObject({
      order_id: "new-1",
      metadata: { razorpay_order_id: "order_new_1", replaces: ["old-1"] },
    });
  });

  it("logs one cancel event per order the database actually cancelled", async () => {
    const t = setup([openOrder({ id: "a", created_at: minutesAgo(40) }), openOrder({ id: "b", created_at: minutesAgo(50) })]);
    // "b" got paid in between, so the database only cancels "a".
    t.repo.cancelPendingByIds.mockResolvedValueOnce({ data: [openOrder({ id: "a" })], error: null });
    await t.run();

    expect(t.cancelEvents().map((e) => e.order_id)).toEqual(["a"]);
  });

  it("creates a plain new order when there are no open ones", async () => {
    const t = setup([]);
    const { body } = await t.run();

    expect(body).toMatchObject({ success: true, reused: false, order_db_id: "new-1" });
    expect(t.repo.cancelPendingByIds).not.toHaveBeenCalled();
    expect(t.notifier.notifyOrderCreated).toHaveBeenCalledTimes(1);
  });
});

describe("CreateOrderFlow: admin connection", () => {
  it("never uses the buyer's connection", async () => {
    const t = setup([openOrder({ created_at: minutesAgo(40) })]);
    await t.run();

    expect(t.ctx.getServerSupabase).not.toHaveBeenCalled();
    for (const mock of [t.repo.findPendingByUserAndImage, t.repo.insertPending, t.repo.cancelPendingByIds, t.repo.insertEvent]) {
      for (const call of mock.mock.calls) expect(call[0]).toBe(ADMIN);
    }
  });

  it("passes the signed-in buyer to every read and write", async () => {
    const t = setup([openOrder({ created_at: minutesAgo(40) })]);
    await t.run();

    expect(t.repo.findPendingByUserAndImage).toHaveBeenCalledWith(ADMIN, "user-1", "photo.webp");
    expect(t.repo.cancelPendingByIds).toHaveBeenCalledWith(ADMIN, "user-1", ["old-1"]);
    expect(t.repo.insertPending.mock.calls[0][1]).toMatchObject({
      user_id: "user-1",
      amount_paise: ORDER_AMOUNT_PAISE,
      currency: ORDER_CURRENCY,
    });
  });
});

describe("CreateOrderFlow: failures", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("returns 500 and creates nothing if open orders can't be read", async () => {
    const t = setup([]);
    t.repo.findPendingByUserAndImage.mockResolvedValueOnce({ data: [], error: { message: "down" } });

    const { status } = await t.run();

    expect(status).toBe(500);
    expect(t.gateway.createOrder).not.toHaveBeenCalled();
    expect(t.repo.insertPending).not.toHaveBeenCalled();
  });

  it("returns 502 and cancels nothing if Razorpay fails", async () => {
    const t = setup([openOrder({ created_at: minutesAgo(40) })]);
    t.gateway.createOrder.mockRejectedValueOnce(new Error("razorpay down"));

    const { status } = await t.run();

    expect(status).toBe(502);
    expect(t.repo.cancelPendingByIds).not.toHaveBeenCalled();
  });

  it("returns 500 and keeps the old orders if the insert fails", async () => {
    const t = setup([openOrder({ created_at: minutesAgo(40) })]);
    t.repo.insertPending.mockResolvedValueOnce({ data: null, error: { message: "insert failed" } });

    const { status } = await t.run();

    expect(status).toBe(500);
    expect(t.repo.cancelPendingByIds).not.toHaveBeenCalled();
  });

  it("still returns the new order if cancelling the old ones fails", async () => {
    const t = setup([openOrder({ created_at: minutesAgo(40) })]);
    t.repo.cancelPendingByIds.mockResolvedValueOnce({ data: [], error: { message: "boom" } });

    const { status, body } = await t.run();

    expect(status).toBe(200);
    expect(body.order_db_id).toBe("new-1");
    expect(t.cancelEvents()).toHaveLength(0);
  });

  it("still succeeds if an event write fails on reuse, and logs it", async () => {
    const t = setup([openOrder()]);
    t.repo.insertEvent.mockResolvedValueOnce({ data: null, error: { message: "event failed" } });

    const { status } = await t.run();

    expect(status).toBe(200);
    expect(console.error).toHaveBeenCalledWith(
      "[create-razorpay-order] Failed to record event:",
      { message: "event failed" },
      { order_id: "old-1", event: "order.checkout_reopened" },
    );
    expect(t.notifier.notifyEventWriteFailed).toHaveBeenCalledWith(
      expect.objectContaining({ event: "order.checkout_reopened" }),
    );
  });

  it("still succeeds and still cancels if order.created can't be written", async () => {
    const t = setup([openOrder({ created_at: minutesAgo(40) })]);
    t.repo.insertEvent.mockResolvedValueOnce({ data: null, error: { message: "event failed" } });

    const { status, body } = await t.run();

    expect(status).toBe(200);
    expect(body.order_db_id).toBe("new-1");
    expect(console.error).toHaveBeenCalledWith(
      "[create-razorpay-order] Failed to record event:",
      { message: "event failed" },
      { order_id: "new-1", event: "order.created" },
    );
    expect(t.repo.cancelPendingByIds).toHaveBeenCalledWith(ADMIN, "user-1", ["old-1"]);
  });
});
