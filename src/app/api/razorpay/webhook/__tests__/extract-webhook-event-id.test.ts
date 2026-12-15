import { describe, expect, it } from "vitest";
import { extractWebhookEventId } from "../WebhookFlow";

const refundProcessed = {
  event: "refund.processed",
  created_at: 1700000000,
  payload: { payment: { entity: { order_id: "order_1" } } },
};

describe("extractWebhookEventId", () => {
  it("uses Razorpay's x-razorpay-event-id header when present", () => {
    expect(extractWebhookEventId(refundProcessed, "evt_abc")).toBe("evt_abc");
  });

  it("falls back to the event, Razorpay order and time without the header", () => {
    expect(extractWebhookEventId(refundProcessed, null)).toBe("refund.processed_order_1_1700000000");
    expect(extractWebhookEventId(refundProcessed, "  ")).toBe("refund.processed_order_1_1700000000");
  });
});
