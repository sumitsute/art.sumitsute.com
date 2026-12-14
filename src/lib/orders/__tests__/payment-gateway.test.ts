import { describe, expect, it, vi } from "vitest";
import { RazorpayGateway } from "../payment-gateway";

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
  it("asks Razorpay to refund the payment and returns the refund id and status", async () => {
    const refund = vi.fn().mockResolvedValue({ id: "rfnd_1", status: "processed" });

    await expect(gatewayWith(refund).refundPayment(input)).resolves.toEqual({ id: "rfnd_1", status: "processed" });
    expect(refund).toHaveBeenCalledWith("pay_1", { amount: 100, receipt: "ref-1", notes: { order_id: "ord-1" } });
  });

  it("reads Razorpay's error description, which isn't an Error", async () => {
    const refund = vi.fn().mockRejectedValue({ statusCode: 400, error: { description: "The payment has been fully refunded already" } });

    await expect(gatewayWith(refund).refundPayment(input)).rejects.toThrow(
      "Razorpay refund error: The payment has been fully refunded already",
    );
  });

  it("keeps the message of a plain Error, e.g. a network failure", async () => {
    const refund = vi.fn().mockRejectedValue(new Error("socket hang up"));

    await expect(gatewayWith(refund).refundPayment(input)).rejects.toThrow("Razorpay refund error: socket hang up");
  });
});
