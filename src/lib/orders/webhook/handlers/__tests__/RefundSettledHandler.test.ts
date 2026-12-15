import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RefundSettledHandler } from "../RefundSettledHandler";
import type { IOrderRepository } from "@/lib/orders/contracts/IOrderRepository";
import type { IOrderNotifier } from "@/lib/orders/contracts/IOrderNotifier";
import type { IRefundRepository } from "@/lib/orders/refunds/contracts";
import type { RefundRow } from "@/lib/orders/refunds/types";
import type { RazorpayRefundEntity } from "@/lib/orders/refunds/razorpay-refund";
import type { WebhookPayload } from "../../WebhookEventHandlerRegistry";
import { makeOrder } from "@/lib/orders/__tests__/order-fixtures";
import type { OrderRow } from "@/lib/orders/types";

const DB = {} as SupabaseClient;
const WEBHOOK_ID = "evt_1";
const ROW_ID = "11111111-2222-4333-8444-555555555555";
const DB_ERROR = { message: "db down" };

function makeRefundRow(overrides: Partial<RefundRow> = {}): RefundRow {
  return {
    id: ROW_ID,
    order_id: "ord-1",
    requested_by: "system",
    status: "processing",
    reason: "Late payment on a cancelled order",
    admin_note: null,
    amount_paise: 100,
    currency: "INR",
    razorpay_payment_id: "pay_1",
    razorpay_refund_id: "rfnd_1",
    failure_reason: null,
    created_at: "2026-12-14T10:00:00Z",
    decided_at: "2026-12-14T10:00:00Z",
    processed_at: null,
    updated_at: "2026-12-14T10:00:00Z",
    ...overrides,
  };
}

function payload(event: string, refund: Partial<RazorpayRefundEntity> = {}): WebhookPayload {
  return {
    event,
    payload: {
      refund: {
        entity: {
          id: "rfnd_1",
          payment_id: "pay_1",
          amount: 100,
          currency: "INR",
          status: event === "refund.failed" ? "failed" : "processed",
          notes: { order_id: "ord-1", refund_id: ROW_ID },
          speed_requested: "optimum",
          speed_processed: "normal",
          acquirer_data: { arn: "7483" },
          ...refund,
        },
      },
      payment: { entity: { id: "pay_1", order_id: "order_1" } },
    },
  };
}

type Lookup = { data: RefundRow | null; error: unknown };

function setup(order: OrderRow | null, row: RefundRow | null) {
  let currentOrder = order;
  let currentRow = row;
  const orderRepo = {
    findByRazorpayOrderId: vi.fn(async () => currentOrder),
    updateToRefunded: vi.fn(async () => {
      if (currentOrder?.status !== "refunding") return { data: null, error: null };
      currentOrder = { ...currentOrder, status: "refunded" };
      return { data: currentOrder, error: null };
    }),
    insertEvent: vi.fn().mockResolvedValue({ data: {}, error: null }),
  };
  const settle = (status: "processed" | "failed") =>
    vi.fn(async (_db: SupabaseClient, _id: string, razorpayRefundId: string, failureReason?: string): Promise<Lookup> => {
      if (!currentRow || !["approved", "processing"].includes(currentRow.status)) {
        return { data: null, error: null };
      }
      currentRow = {
        ...currentRow,
        status,
        razorpay_refund_id: razorpayRefundId,
        ...(failureReason && { failure_reason: failureReason }),
      };
      return { data: currentRow, error: null };
    });
  const refundRepo = {
    findById: vi.fn(async (): Promise<Lookup> => ({ data: currentRow, error: null })),
    findByRazorpayRefundId: vi.fn(async (): Promise<Lookup> => ({ data: currentRow, error: null })),
    findLiveByPaymentId: vi.fn(async (): Promise<Lookup> => ({ data: currentRow, error: null })),
    markProcessed: settle("processed"),
    markFailedByRazorpay: settle("failed"),
  };
  const notifier = {
    notifyRefundProcessed: vi.fn(),
    notifyRefundFailed: vi.fn(),
    notifyRefundNeedsCheck: vi.fn(),
    notifyOrderError: vi.fn(),
    notifyWebhookError: vi.fn(),
    notifyEventWriteFailed: vi.fn(),
  };
  const handler = new RefundSettledHandler(
    orderRepo as unknown as IOrderRepository,
    refundRepo as unknown as IRefundRepository,
    notifier as unknown as IOrderNotifier,
  );
  const run = async (p: WebhookPayload) => {
    const res = await handler.handle(DB, p, WEBHOOK_ID);
    return { status: res.status, body: await res.json() };
  };
  return {
    run,
    orderRepo,
    refundRepo,
    notifier,
    events: () => orderRepo.insertEvent.mock.calls.map(([, input]) => input),
    order: () => currentOrder,
    row: () => currentRow,
  };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RefundSettledHandler: refund.processed", () => {
  it("marks the refund processed and the order refunded, records it with Razorpay's refund and tells the owner", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());

    expect(await t.run(payload("refund.processed"))).toEqual({ status: 200, body: { status: "refunded" } });

    expect(t.refundRepo.markProcessed).toHaveBeenCalledWith(DB, ROW_ID, "rfnd_1");
    expect(t.order()?.status).toBe("refunded");
    expect(t.events()).toEqual([
      {
        order_id: "ord-1",
        event: "order.refunded",
        metadata: expect.objectContaining({
          event: "refund.processed",
          webhook_event_id: WEBHOOK_ID,
          from: "refunding",
          to: "refunded",
          refund_id: ROW_ID,
          razorpay_refund: expect.objectContaining({ id: "rfnd_1", status: "processed", acquirer_data: { arn: "7483" } }),
        }),
      },
    ]);
    expect(t.notifier.notifyRefundProcessed).toHaveBeenCalledTimes(1);
    expect(t.notifier.notifyRefundProcessed).toHaveBeenCalledWith(
      expect.objectContaining({ status: "refunded" }),
      expect.objectContaining({ status: "processed" }),
      expect.objectContaining({ id: "rfnd_1" }),
    );
  });

  it("finds the row by our id in the notes first", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());

    await t.run(payload("refund.processed"));

    expect(t.refundRepo.findById).toHaveBeenCalledWith(DB, ROW_ID);
    expect(t.refundRepo.findByRazorpayRefundId).not.toHaveBeenCalled();
  });

  it("skips a notes id that isn't a uuid and finds the row by Razorpay's refund id", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());

    await t.run(payload("refund.processed", { notes: { refund_id: "not-a-uuid" } }));

    expect(t.refundRepo.findById).not.toHaveBeenCalledWith(DB, "not-a-uuid");
    expect(t.refundRepo.findByRazorpayRefundId).toHaveBeenCalledWith(DB, "rfnd_1");
  });

  it("finds a row whose refund id was never saved by the payment, and saves the id", async () => {
    const t = setup(makeOrder({ status: "refunding" }), null);
    const unsaved = makeRefundRow({ status: "approved", razorpay_refund_id: null });
    t.refundRepo.findByRazorpayRefundId.mockResolvedValueOnce({ data: null, error: null });
    t.refundRepo.findLiveByPaymentId.mockResolvedValueOnce({ data: unsaved, error: null });
    t.refundRepo.markProcessed.mockResolvedValueOnce({
      data: { ...unsaved, status: "processed", razorpay_refund_id: "rfnd_1" },
      error: null,
    });

    const res = await t.run(payload("refund.processed", { notes: [] }));

    expect(res.body).toEqual({ status: "refunded" });
    expect(t.refundRepo.findLiveByPaymentId).toHaveBeenCalledWith(DB, "pay_1");
    expect(t.refundRepo.markProcessed).toHaveBeenCalledWith(DB, ROW_ID, "rfnd_1");
  });

  it("on a repeat delivery, only records it: no update and no second message", async () => {
    const t = setup(makeOrder({ status: "refunded" }), makeRefundRow({ status: "processed" }));

    expect(await t.run(payload("refund.processed"))).toEqual({ status: 200, body: { status: "already_refunded" } });

    expect(t.orderRepo.updateToRefunded).not.toHaveBeenCalled();
    expect(t.notifier.notifyRefundProcessed).not.toHaveBeenCalled();
    expect(t.events()).toEqual([
      expect.objectContaining({
        event: "webhook.received",
        metadata: expect.objectContaining({ webhook_event_id: WEBHOOK_ID, outcome: "already_refunded" }),
      }),
    ]);
  });

  it("answers 500 and alerts when the order update fails, and the retry finishes it", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());
    t.orderRepo.updateToRefunded.mockResolvedValueOnce({ data: null, error: DB_ERROR } as never);

    const first = await t.run(payload("refund.processed"));
    expect(first.status).toBe(500);
    expect(t.row()?.status).toBe("processed");
    expect(t.notifier.notifyOrderError).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ord-1" }),
      expect.stringContaining("Could not mark the order refunded: db down"),
      { razorpayPaymentId: "pay_1" },
    );

    const retry = await t.run(payload("refund.processed"));
    expect(retry.body).toEqual({ status: "refunded" });
    expect(t.order()?.status).toBe("refunded");
    expect(t.notifier.notifyRefundProcessed).toHaveBeenCalledTimes(1);
  });

  it("answers 500 when the event write fails, without a second message on the retry", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());
    t.orderRepo.insertEvent.mockResolvedValueOnce({ data: null, error: DB_ERROR });

    expect((await t.run(payload("refund.processed"))).status).toBe(500);
    expect(t.notifier.notifyEventWriteFailed).toHaveBeenCalledTimes(1);

    expect((await t.run(payload("refund.processed"))).body).toEqual({ status: "already_refunded" });
    expect(t.notifier.notifyRefundProcessed).toHaveBeenCalledTimes(1);
  });

  it("answers 500 when the refund row update fails, before touching the order", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());
    t.refundRepo.markProcessed.mockResolvedValueOnce({ data: null, error: DB_ERROR });

    expect((await t.run(payload("refund.processed"))).status).toBe(500);
    expect(t.orderRepo.updateToRefunded).not.toHaveBeenCalled();
  });

  it("answers 500 when the lookup fails", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());
    t.refundRepo.findById.mockResolvedValueOnce({ data: null, error: DB_ERROR });

    expect((await t.run(payload("refund.processed"))).status).toBe(500);
    expect(t.refundRepo.markProcessed).not.toHaveBeenCalled();
  });

  it("changes nothing when our row already failed, and warns the owner not to refund again", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow({ status: "failed" }));

    expect((await t.run(payload("refund.processed"))).body).toEqual({ status: "mismatch" });

    expect(t.orderRepo.updateToRefunded).not.toHaveBeenCalled();
    expect(t.notifier.notifyRefundNeedsCheck).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: "rfnd_1" }),
      expect.stringContaining("is failed. Nothing changed. Razorpay did refund this payment: don't refund it again by hand."),
    );
  });

  it("marks the row processed with its own event, leaves an order that isn't refunding, and says so", async () => {
    const t = setup(makeOrder({ status: "paid" }), makeRefundRow());

    expect((await t.run(payload("refund.processed"))).body).toEqual({ status: "order_not_refunding" });

    expect(t.row()?.status).toBe("processed");
    expect(t.orderRepo.updateToRefunded).not.toHaveBeenCalled();
    expect(t.events()).toEqual([
      expect.objectContaining({
        event: "refund.processed",
        metadata: expect.objectContaining({ refund_id: ROW_ID, order_status: "paid", webhook_event_id: WEBHOOK_ID }),
      }),
    ]);
    expect(t.notifier.notifyRefundNeedsCheck).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      `Refund row ${ROW_ID} marked processed; the order is paid and was not changed`,
    );
  });

  it("records and reports a row it moved even when the order was already refunded", async () => {
    const t = setup(makeOrder({ status: "refunded" }), makeRefundRow());

    expect((await t.run(payload("refund.processed"))).body).toEqual({ status: "order_not_refunding" });

    expect(t.events()).toEqual([expect.objectContaining({ event: "refund.processed" })]);
    expect(t.notifier.notifyRefundNeedsCheck).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      `Refund row ${ROW_ID} marked processed; the order was already refunded`,
    );
  });

  it("treats an order refunded by a copy of this webhook between read and update as a repeat", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow({ status: "processed" }));
    t.orderRepo.updateToRefunded.mockResolvedValueOnce({ data: null, error: null } as never);
    t.orderRepo.findByRazorpayOrderId
      .mockResolvedValueOnce(makeOrder({ status: "refunding" }))
      .mockResolvedValueOnce(makeOrder({ status: "refunded" }));

    expect((await t.run(payload("refund.processed"))).body).toEqual({ status: "already_refunded" });
    expect(t.notifier.notifyRefundProcessed).not.toHaveBeenCalled();
    expect(t.notifier.notifyRefundNeedsCheck).not.toHaveBeenCalled();
  });
});

describe("RefundSettledHandler: refund.failed", () => {
  it("marks the refund failed with what Razorpay said, leaves the order refunding and tells the owner", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());
    const reason = "Razorpay reported refund rfnd_1 failed (speed requested optimum, processed normal)";

    expect(await t.run(payload("refund.failed"))).toEqual({ status: 200, body: { status: "refund_failed" } });

    expect(t.refundRepo.markFailedByRazorpay).toHaveBeenCalledWith(DB, ROW_ID, "rfnd_1", reason);
    expect(t.orderRepo.updateToRefunded).not.toHaveBeenCalled();
    expect(t.order()?.status).toBe("refunding");
    expect(t.notifier.notifyRefundFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ord-1" }),
      expect.objectContaining({ status: "failed" }),
      reason,
    );
    expect(t.events()).toEqual([
      expect.objectContaining({
        event: "refund.failed",
        metadata: expect.objectContaining({
          webhook_event_id: WEBHOOK_ID,
          failure_reason: reason,
          razorpay_refund: expect.objectContaining({ status: "failed" }),
        }),
      }),
    ]);
  });

  it("on a repeat delivery, only records it", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow({ status: "failed" }));

    expect((await t.run(payload("refund.failed"))).body).toEqual({ status: "already_failed" });
    expect(t.refundRepo.markFailedByRazorpay).not.toHaveBeenCalled();
    expect(t.notifier.notifyRefundFailed).not.toHaveBeenCalled();
  });

  it("sends no second message when another delivery marked it failed first", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());
    t.refundRepo.markFailedByRazorpay.mockResolvedValueOnce({ data: null, error: null });
    t.refundRepo.findById
      .mockResolvedValueOnce({ data: makeRefundRow(), error: null })
      .mockResolvedValueOnce({ data: makeRefundRow({ status: "failed" }), error: null });

    expect((await t.run(payload("refund.failed"))).body).toEqual({ status: "already_failed" });
    expect(t.notifier.notifyRefundFailed).not.toHaveBeenCalled();
  });

  it("changes nothing, and tells the owner, when our row is already processed", async () => {
    const t = setup(makeOrder({ status: "refunded" }), makeRefundRow({ status: "processed" }));

    expect((await t.run(payload("refund.failed"))).body).toEqual({ status: "mismatch" });
    expect(t.notifier.notifyRefundNeedsCheck).toHaveBeenCalledTimes(1);
  });
});

describe("RefundSettledHandler: other cases", () => {
  it("records a refund this site didn't start and tells the owner, flagging a partial refund", async () => {
    const t = setup(makeOrder({ status: "paid", amount_paise: 100 }), null);

    const res = await t.run(payload("refund.processed", { id: "rfnd_dash", amount: 50, notes: [] }));

    expect(res.body).toEqual({ status: "recorded_outside_refund" });
    expect(t.orderRepo.updateToRefunded).not.toHaveBeenCalled();
    expect(t.events()).toEqual([
      expect.objectContaining({
        event: "refund.outside_site",
        metadata: expect.objectContaining({ order_status: "paid", partial: true, webhook_event_id: WEBHOOK_ID }),
      }),
    ]);
    expect(t.notifier.notifyRefundNeedsCheck).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: "rfnd_dash" }),
      "Refund not started by this site · order stays paid · partial refund: ₹0.50 of ₹1.00",
    );
  });

  it("treats a row with a different Razorpay refund id as not ours", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow({ razorpay_refund_id: "rfnd_other" }));

    expect((await t.run(payload("refund.processed", { id: "rfnd_dash" }))).body).toEqual({
      status: "recorded_outside_refund",
    });
    expect(t.refundRepo.markProcessed).not.toHaveBeenCalled();
  });

  it("treats a row of another order as not ours", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow({ order_id: "ord-2" }));

    expect((await t.run(payload("refund.processed"))).body).toEqual({ status: "recorded_outside_refund" });
  });

  it("reports a refund status it doesn't handle and changes nothing", async () => {
    const t = setup(makeOrder({ status: "refunding" }), makeRefundRow());

    expect((await t.run(payload("refund.processed", { status: "pending" }))).body).toEqual({
      status: "unexpected_status",
    });
    expect(t.refundRepo.markProcessed).not.toHaveBeenCalled();
    expect(t.notifier.notifyOrderError).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('refund status "pending"'),
      { razorpayPaymentId: "pay_1" },
    );
  });

  it("tells the owner about a refund for an unknown Razorpay order", async () => {
    const t = setup(null, null);

    expect((await t.run(payload("refund.processed"))).body).toEqual({ status: "order_not_found" });
    expect(t.notifier.notifyWebhookError).toHaveBeenCalledWith(expect.stringContaining("rfnd_1"), "order_1");
  });

  it("tells the owner about a refund on a payment without a Razorpay order", async () => {
    const t = setup(makeOrder(), null);
    const p = payload("refund.processed");
    p.payload.payment = { entity: { id: "pay_1" } };

    expect((await t.run(p)).body).toEqual({ status: "order_not_found" });
    expect(t.notifier.notifyWebhookError).toHaveBeenCalledWith(expect.stringContaining("without a Razorpay order"));
    expect(t.orderRepo.findByRazorpayOrderId).not.toHaveBeenCalled();
  });

  it("ignores a payload without a refund", async () => {
    const t = setup(makeOrder(), null);

    expect((await t.run({ event: "refund.processed", payload: {} })).body).toEqual({ status: "ignored" });
    expect(t.orderRepo.findByRazorpayOrderId).not.toHaveBeenCalled();
  });
});
