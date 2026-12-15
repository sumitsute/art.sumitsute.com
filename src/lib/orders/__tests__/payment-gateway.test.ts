import { describe, expect, it, vi } from "vitest";
import { RazorpayApiError, RazorpayGateway } from "../payment-gateway";

/** A gateway whose Razorpay SDK refund call is replaced by `refund`. */
function gatewayWith(refund: ReturnType<typeof vi.fn>) {
  const gateway = new RazorpayGateway({ keyId: "rzp_test_x", keySecret: "secret", webhookSecret: "whsec" });
  (gateway as unknown as { razorpay: { payments: { refund: typeof refund } } }).razorpay = {
    payments: { refund },
  };
  return gateway;
}

const input = { paymentId: "pay_1", amountPaise: 100, receipt: "ref-1", notes: { order_id: "ord-1" } };

describe("RazorpayGateway.refundPayment", () => {
  it("asks Razorpay to refund the payment and returns the refund id, status and a copy of the refund", async () => {
    const refund = vi.fn().mockResolvedValue({ id: "rfnd_1", status: "processed", amount: 100, payment_id: "pay_1" });

    await expect(gatewayWith(refund).refundPayment(input)).resolves.toEqual({
      id: "rfnd_1",
      status: "processed",
      refund: expect.objectContaining({ id: "rfnd_1", status: "processed", amount_paise: 100, payment_id: "pay_1" }),
    });
    expect(refund).toHaveBeenCalledWith("pay_1", { amount: 100, receipt: "ref-1", notes: { order_id: "ord-1" } });
  });

  it("reads Razorpay's error description, which isn't an Error", async () => {
    const refund = vi.fn().mockRejectedValue({ statusCode: 400, error: { description: "The payment has been fully refunded already" } });

    await expect(gatewayWith(refund).refundPayment(input)).rejects.toThrow(
      "Razorpay refund error: The payment has been fully refunded already",
    );
  });

  it("keeps every field of Razorpay's error, with the code in the message", async () => {
    const refund = vi.fn().mockRejectedValue({
      statusCode: 400,
      error: {
        code: "BAD_REQUEST_ERROR",
        description: "Refund amount exceeds the captured amount",
        source: "business",
        step: "payment_initiation",
        reason: "input_validation_failed",
        field: "amount",
        metadata: {},
      },
    });

    const error = await gatewayWith(refund).refundPayment(input).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RazorpayApiError);
    expect((error as RazorpayApiError).message).toBe(
      "Razorpay refund error: BAD_REQUEST_ERROR: Refund amount exceeds the captured amount",
    );
    expect((error as RazorpayApiError).details).toEqual({
      statusCode: 400,
      code: "BAD_REQUEST_ERROR",
      description: "Refund amount exceeds the captured amount",
      source: "business",
      step: "payment_initiation",
      reason: "input_validation_failed",
      field: "amount",
    });
  });

  it("shows an error shape it doesn't know as JSON, not [object Object]", async () => {
    const refund = vi.fn().mockRejectedValue({ statusCode: 502, message: "Bad gateway" });

    await expect(gatewayWith(refund).refundPayment(input)).rejects.toThrow(
      'Razorpay refund error: {"statusCode":502,"message":"Bad gateway"}',
    );
  });

  it("keeps the message of a plain Error, e.g. a network failure", async () => {
    const refund = vi.fn().mockRejectedValue(new Error("socket hang up"));

    await expect(gatewayWith(refund).refundPayment(input)).rejects.toThrow("Razorpay refund error: socket hang up");
  });
});
