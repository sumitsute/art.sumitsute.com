import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { VerifyPaymentFlow } from "../VerifyPaymentFlow";
import type { OrderFlowContext } from "../../order-flow-context";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { IOrderValidator } from "@/lib/orders/contracts/IOrderValidator";
import type { PaymentGateway } from "@/lib/orders/payment-gateway";
import { makeOrder } from "@/lib/orders/__tests__/order-fixtures";
import type { OrderRow } from "@/lib/orders/types";

const ADMIN = { name: "admin" } as unknown as SupabaseClient;
const BUYER = { name: "buyer" } as unknown as SupabaseClient;
const WRITE_FAILED = { data: null, error: { message: "insert failed" } };

function setup(order: OrderRow = makeOrder()) {
  const repo = {
    findById: vi.fn().mockResolvedValue({ data: order, error: null }),
    updateToPaid: vi.fn().mockResolvedValue({ data: { ...order, status: "paid" }, error: null, raceRecovered: false }),
    insertEvent: vi.fn().mockResolvedValue({ data: {}, error: null }),
  };
  const notifier = {
    notifyPaymentVerified: vi.fn(),
    notifyEventWriteFailed: vi.fn(),
  };
  const gateway = { verifyPayment: vi.fn().mockReturnValue(true) };
  const validator = {
    validateVerifyPaymentRequest: vi.fn().mockReturnValue({
      valid: true,
      value: {
        razorpayOrderId: order.razorpay_order_id,
        razorpayPaymentId: "pay_1",
        razorpaySignature: "sig",
        orderDbId: order.id,
      },
    }),
  };
  const ctx: OrderFlowContext = {
    user: { id: "user-1", accessToken: "jwt" },
    getServerSupabase: vi.fn().mockResolvedValue(BUYER),
    getAdminSupabase: vi.fn().mockReturnValue(ADMIN),
  };
  const flow = new VerifyPaymentFlow({
    orderRepo: repo as unknown as IOrderRepository,
    paymentGateway: gateway as unknown as PaymentGateway,
    orderNotifier: notifier as unknown as IOrderNotifier,
    validator: validator as unknown as IOrderValidator,
  });
  const run = async () => {
    const res = await flow.execute(new Request("http://localhost/api", { method: "POST", body: "{}" }), ctx);
    return { status: res.status, body: await res.json() };
  };
  const events = () => repo.insertEvent.mock.calls.map(([db, input]) => ({ db, ...input }));
  return { repo, notifier, run, events };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("VerifyPaymentFlow: the order history", () => {
  it("records payment.verified through the admin connection", async () => {
    const t = setup();
    const { status } = await t.run();

    expect(status).toBe(200);
    expect(t.events()).toEqual([
      expect.objectContaining({ db: ADMIN, event: "payment.verified", order_id: "ord-1" }),
    ]);
  });

  it("still confirms payment to the buyer, and alerts the owner, when the event write fails", async () => {
    const t = setup();
    t.repo.insertEvent.mockResolvedValueOnce(WRITE_FAILED);

    const { status, body } = await t.run();

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(t.notifier.notifyPaymentVerified).toHaveBeenCalledTimes(1);
    expect(t.notifier.notifyEventWriteFailed).toHaveBeenCalledWith(
      expect.objectContaining({ event: "payment.verified" }),
    );
  });

  it("records payment.duplicate_verify when the order is already paid", async () => {
    const t = setup(makeOrder({ status: "paid" }));
    const { body } = await t.run();

    expect(body.message).toBe("already_paid");
    expect(t.events()).toEqual([expect.objectContaining({ event: "payment.duplicate_verify" })]);
    expect(t.repo.updateToPaid).not.toHaveBeenCalled();
  });

  it("records payment.duplicate_verify when a race already marked it paid", async () => {
    const t = setup();
    t.repo.updateToPaid.mockResolvedValueOnce({ data: makeOrder({ status: "paid" }), error: null, raceRecovered: true });

    const { body } = await t.run();

    expect(body.message).toBe("already_paid");
    expect(t.events()).toEqual([expect.objectContaining({ event: "payment.duplicate_verify" })]);
    expect(t.notifier.notifyPaymentVerified).not.toHaveBeenCalled();
  });

  it("answers already_paid even if that duplicate record fails", async () => {
    const t = setup(makeOrder({ status: "paid" }));
    t.repo.insertEvent.mockResolvedValueOnce(WRITE_FAILED);

    const { status, body } = await t.run();

    expect(status).toBe(200);
    expect(body.message).toBe("already_paid");
    expect(t.notifier.notifyEventWriteFailed).toHaveBeenCalledTimes(1);
  });
});

describe("VerifyPaymentFlow: a payment on a closed order", () => {
  it.each(["cancelled", "expired", "refunding", "refunded"] as const)(
    "tells the buyer a payment on a %s order will be refunded, without touching the order",
    async (status) => {
      const t = setup(makeOrder({ status }));

      const { status: http, body } = await t.run();

      expect(http).toBe(409);
      expect(body).toMatchObject({ success: false, outcome: "refunding" });
      expect(t.repo.updateToPaid).not.toHaveBeenCalled();
      expect(t.notifier.notifyPaymentVerified).not.toHaveBeenCalled();
      expect(t.events()).toEqual([
        expect.objectContaining({ db: ADMIN, event: "payment.late_verify" }),
      ]);
    },
  );

  it("tells the buyer it will be refunded when the order closed just before marking it paid", async () => {
    const t = setup();
    t.repo.updateToPaid.mockResolvedValueOnce({ data: null, error: { code: "PGRST116" } });
    t.repo.findById
      .mockResolvedValueOnce({ data: makeOrder(), error: null })
      .mockResolvedValueOnce({ data: makeOrder({ status: "expired" }), error: null });

    const { status, body } = await t.run();

    expect(status).toBe(409);
    expect(body.outcome).toBe("refunding");
  });

  it("treats an order that is already printing as already paid", async () => {
    const t = setup(makeOrder({ status: "printing" }));

    const { status, body } = await t.run();

    expect(status).toBe(200);
    expect(body.message).toBe("already_paid");
    expect(t.repo.updateToPaid).not.toHaveBeenCalled();
  });
});
