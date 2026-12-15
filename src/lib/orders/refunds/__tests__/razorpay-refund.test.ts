import { describe, expect, it } from "vitest";
import { describeRefund, toRefundSnapshot } from "../razorpay-refund";

describe("toRefundSnapshot", () => {
  it("keeps the fields of a refund entity as Razorpay sends them", () => {
    expect(
      toRefundSnapshot({
        id: "rfnd_1",
        entity: "refund",
        payment_id: "pay_1",
        amount: 100,
        currency: "INR",
        status: "processed",
        receipt: "ref-1",
        notes: { order_id: "ord-1", refund_id: "ref-1" },
        speed_requested: "optimum",
        speed_processed: "normal",
        acquirer_data: { arn: "7483", rrn: null },
        batch_id: null,
        created_at: 1700000000,
      }),
    ).toEqual({
      id: "rfnd_1",
      payment_id: "pay_1",
      status: "processed",
      amount_paise: 100,
      currency: "INR",
      speed_requested: "optimum",
      speed_processed: "normal",
      acquirer_data: { arn: "7483" },
      receipt: "ref-1",
      notes: { order_id: "ord-1", refund_id: "ref-1" },
      created_at: 1700000000,
    });
  });

  it("reads the empty notes Razorpay sends as [] and fills in what is missing", () => {
    expect(toRefundSnapshot({ id: "rfnd_1", notes: [] })).toEqual({
      id: "rfnd_1",
      payment_id: null,
      status: "unknown",
      amount_paise: null,
      currency: null,
      speed_requested: null,
      speed_processed: null,
      acquirer_data: {},
      receipt: null,
      notes: {},
      created_at: null,
    });
  });

  it("returns null without a refund id", () => {
    expect(toRefundSnapshot(undefined)).toBeNull();
    expect(toRefundSnapshot({ status: "processed" })).toBeNull();
  });
});

describe("describeRefund", () => {
  it("puts the id, amount, status, speed and bank references on one line", () => {
    const refund = toRefundSnapshot({
      id: "rfnd_1",
      amount: 100,
      status: "processed",
      speed_requested: "optimum",
      speed_processed: "instant",
      acquirer_data: { utr: "U1" },
    });
    expect(describeRefund(refund!)).toBe("rfnd_1 · ₹1.00 · processed · speed instant · utr U1");
  });
});
