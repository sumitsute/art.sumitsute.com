import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { createHmac } from "node:crypto";

import { ORDER_AMOUNT_PAISE, ORDER_CURRENCY, ORDER_PRINT_SIZE } from "../constants";
import { validateShipping, extractShipping } from "../shipping-validator";
import {
  createRazorpayOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
} from "../razorpay";
import type { RazorpayOrderResult } from "../razorpay";
import { sendOwnerOrderEmail } from "../email";
import { escapeHtml } from "@/lib/escape-html";
import { resetPaymentGateway } from "../payment-gateway";
import type { OrderRow, PaymentVerificationPayload } from "../types";

// ---------------------------------------------------------------------------
// Mocks — use vi.hoisted so hoisted vi.mock factories can reference them
// ---------------------------------------------------------------------------

const { mockRazorpayCreate, mockResendSend } = vi.hoisted(() => ({
  mockRazorpayCreate: vi.fn(),
  mockResendSend: vi.fn(),
}));

vi.mock("razorpay", () => ({
  default: vi.fn(function () {
    return { orders: { create: mockRazorpayCreate } };
  }),
}));

vi.mock("resend", () => ({
  Resend: vi.fn(function () {
    return { emails: { send: mockResendSend } };
  }),
}));

beforeEach(() => {
  mockRazorpayCreate.mockClear();
  mockResendSend.mockClear();
  resetPaymentGateway();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function hmac(data: string, secret: string): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}

function makeOrderRow(overrides?: Partial<OrderRow>): OrderRow {
  return {
    id: "ord-test-001",
    user_id: "user-abc-123",
    image_filename: "sunset-palace.jpg",
    image_src: "/images/sunset-palace.jpg",
    image_title: "Sunset Palace",
    amount_paise: ORDER_AMOUNT_PAISE,
    currency: "INR",
    print_size: "12x18 inches",
    status: "paid",
    razorpay_order_id: "rzp_order_test",
    razorpay_payment_id: "rzp_pay_test",
    razorpay_signature: "sig_test",
    paid_at: "2026-06-05T12:00:00Z",
    shipping_name: "Rohit Sharma",
    shipping_phone: "+919876543210",
    shipping_email: "rohit@example.com",
    shipping_address: "42 Marine Drive",
    shipping_city: "Mumbai",
    shipping_pincode: "400001",
    shipping_state: "",
    tracking_company: null,
    tracking_url: null,
    tracking_number: null,
    cancelled_at: null,
    created_at: "2026-06-05T12:00:00Z",
    updated_at: "2026-06-05T12:00:00Z",
    ...overrides,
  };
}

const validShipping = {
  name: "Rohit Sharma",
  phone: "+919876543210",
  email: "rohit@example.com",
  address: "42 Marine Drive, Colaba",
  city: "Mumbai",
  pincode: "400001",
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

describe("constants", () => {
  it("amount is a positive integer greater than 0", () => {
    expect(ORDER_AMOUNT_PAISE).toBeGreaterThan(0);
  });

  it("currency is INR", () => {
    expect(ORDER_CURRENCY).toBe("INR");
  });

  it("print size is 12x18 inches", () => {
    expect(ORDER_PRINT_SIZE).toBe("12x18 inches");
  });
});

// ---------------------------------------------------------------------------
// escapeHtml
// ---------------------------------------------------------------------------

describe("escapeHtml", () => {
  it("escapes & < > \" '", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it("passes safe strings through unchanged", () => {
    expect(escapeHtml("Hello world")).toBe("Hello world");
  });

  it("handles empty string", () => {
    expect(escapeHtml("")).toBe("");
  });
});

// ---------------------------------------------------------------------------
// validateShipping
// ---------------------------------------------------------------------------

describe("validateShipping", () => {
  it("accepts valid complete input", () => {
    const result = validateShipping(validShipping);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual({});
  });

  it("rejects null / non-object input", () => {
    expect(validateShipping(null).valid).toBe(false);
    expect(validateShipping("string").valid).toBe(false);
    expect(validateShipping(undefined).valid).toBe(false);
  });

  it("reports all fields missing", () => {
    const result = validateShipping({});
    for (const field of ["name", "phone", "email", "address", "city", "pincode"]) {
      expect(result.errors[field]).toBeTruthy();
    }
    expect(result.valid).toBe(false);
  });

  it("rejects name shorter than 2 characters", () => {
    const result = validateShipping({ ...validShipping, name: "A" });
    expect(result.valid).toBe(false);
    expect(result.errors.name).toMatch(/at least 2/i);
  });

  it("rejects name longer than 100 characters", () => {
    const result = validateShipping({ ...validShipping, name: "A".repeat(101) });
    expect(result.valid).toBe(false);
    expect(result.errors.name).toMatch(/at most 100/i);
  });

  it("rejects phone without +91 when starting with 0-5", () => {
    const result = validateShipping({ ...validShipping, phone: "1234567890" });
    expect(result.valid).toBe(false);
    expect(result.errors.phone).toBeTruthy();
  });

  it("accepts 10-digit phone without +91 starting with 6-9", () => {
    const result = validateShipping({ ...validShipping, phone: "9876543210" });
    expect(result.valid).toBe(true);
  });

  it("accepts phone with +91 prefix", () => {
    const result = validateShipping({ ...validShipping, phone: "+919876543210" });
    expect(result.valid).toBe(true);
  });

  it("accepts phone with 0 prefix for valid Indian numbers", () => {
    const result = validateShipping({ ...validShipping, phone: "09876543210" });
    expect(result.valid).toBe(true);
  });

  it("rejects 0-prefixed phone starting with 0-5", () => {
    const result = validateShipping({ ...validShipping, phone: "01234567890" });
    expect(result.valid).toBe(false);
  });

  it("rejects invalid email format", () => {
    const result = validateShipping({ ...validShipping, email: "not-an-email" });
    expect(result.valid).toBe(false);
    expect(result.errors.email).toMatch(/valid email/i);
  });

  it("rejects address shorter than 5 characters", () => {
    const result = validateShipping({ ...validShipping, address: "AB" });
    expect(result.valid).toBe(false);
    expect(result.errors.address).toMatch(/at least 5/i);
  });

  it("rejects city shorter than 2 characters", () => {
    const result = validateShipping({ ...validShipping, city: "X" });
    expect(result.valid).toBe(false);
    expect(result.errors.city).toMatch(/at least 2/i);
  });

  it("rejects 5-digit pincode", () => {
    const result = validateShipping({ ...validShipping, pincode: "12345" });
    expect(result.valid).toBe(false);
    expect(result.errors.pincode).toMatch(/valid.*6/i);
  });

  it("rejects non-digit pincode", () => {
    const result = validateShipping({ ...validShipping, pincode: "abcd12" });
    expect(result.valid).toBe(false);
    expect(result.errors.pincode).toMatch(/valid/i);
  });

  it("trims whitespace from fields before validation", () => {
    const result = validateShipping({
      ...validShipping,
      name: "  Rohit  ",
      pincode: "  400001  ",
    });
    expect(result.valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// extractShipping
// ---------------------------------------------------------------------------

describe("extractShipping", () => {
  it("returns ShippingFields for valid input", () => {
    const fields = extractShipping(validShipping);
    expect(fields).not.toBeNull();
    expect(fields!.name).toBe("Rohit Sharma");
    expect(fields!.pincode).toBe("400001");
  });

  it("returns null for invalid input", () => {
    expect(extractShipping({})).toBeNull();
  });

  it("trims and defaults state to empty string", () => {
    const fields = extractShipping(validShipping);
    expect(fields!.state).toBe("");
  });

  it("uses provided state value", () => {
    const fields = extractShipping({ ...validShipping, state: "Maharashtra" });
    expect(fields!.state).toBe("Maharashtra");
  });
});

// ---------------------------------------------------------------------------
// verifyPaymentSignature
// ---------------------------------------------------------------------------

describe("verifyPaymentSignature", () => {
  beforeEach(() => {
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
  });

  afterEach(() => {
    delete process.env.RAZORPAY_KEY_SECRET;
  });

  it("returns true for a valid signature", () => {
    const orderId = "order_test_123";
    const paymentId = "pay_test_456";
    const signature = hmac(`${orderId}|${paymentId}`, "rzp_test_secret");

    const payload: PaymentVerificationPayload = {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    };

    expect(verifyPaymentSignature(payload)).toBe(true);
  });

  it("returns false when order_id is tampered", () => {
    const signature = hmac(`real_order|pay_test`, "rzp_test_secret");
    const payload: PaymentVerificationPayload = {
      razorpay_order_id: "tampered_order",
      razorpay_payment_id: "pay_test",
      razorpay_signature: signature,
    };
    expect(verifyPaymentSignature(payload)).toBe(false);
  });

  it("returns false when payment_id is tampered", () => {
    const signature = hmac(`order_test|real_pay`, "rzp_test_secret");
    const payload: PaymentVerificationPayload = {
      razorpay_order_id: "order_test",
      razorpay_payment_id: "tampered_pay",
      razorpay_signature: signature,
    };
    expect(verifyPaymentSignature(payload)).toBe(false);
  });

  it("returns false when signature is tampered", () => {
    const payload: PaymentVerificationPayload = {
      razorpay_order_id: "order_test",
      razorpay_payment_id: "pay_test",
      razorpay_signature: "tampered_sig",
    };
    expect(verifyPaymentSignature(payload)).toBe(false);
  });

  it("returns false when key secret is not set", () => {
    delete process.env.RAZORPAY_KEY_SECRET;
    const payload: PaymentVerificationPayload = {
      razorpay_order_id: "o",
      razorpay_payment_id: "p",
      razorpay_signature: "s",
    };
    expect(verifyPaymentSignature(payload)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// verifyWebhookSignature
// ---------------------------------------------------------------------------

describe("verifyWebhookSignature", () => {
  beforeEach(() => {
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_test";
  });

  afterEach(() => {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  it("returns true for a valid signature", () => {
    const body = JSON.stringify({ event: "payment.captured", payload: {} });
    const signature = hmac(body, "whsec_test");
    expect(verifyWebhookSignature(body, signature)).toBe(true);
  });

  it("returns false for a tampered body", () => {
    const body = JSON.stringify({ event: "payment.captured", payload: {} });
    const signature = hmac(body, "whsec_test");
    expect(verifyWebhookSignature(body + "x", signature)).toBe(false);
  });

  it("returns false when webhook secret is not set", () => {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    expect(verifyWebhookSignature("{}", "sig")).toBe(false);
  });

  it("returns true for empty body", () => {
    const body = "";
    const signature = hmac(body, "whsec_test");
    expect(verifyWebhookSignature(body, signature)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// createRazorpayOrder
// ---------------------------------------------------------------------------

describe("createRazorpayOrder", () => {
  beforeEach(() => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_key";
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
  });

  afterEach(() => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
  });

  it("calls Razorpay API with correct amount, currency, and receipt", async () => {
    const mockResponse = {
      id: "order_abc123",
      amount: ORDER_AMOUNT_PAISE,
      amount_due: ORDER_AMOUNT_PAISE,
      amount_paid: 0,
      currency: "INR",
      status: "created" as const,
      receipt: "rcpt_test_1",
      created_at: 1717000000,
      entity: "order",
      attempts: 0,
    };

    mockRazorpayCreate.mockResolvedValueOnce(mockResponse);

    const result: RazorpayOrderResult = await createRazorpayOrder("rcpt_test_1");

    expect(mockRazorpayCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: ORDER_AMOUNT_PAISE,
        currency: "INR",
        receipt: "rcpt_test_1",
      }),
    );
    expect(result.id).toBe("order_abc123");
    expect(result.amount).toBe(ORDER_AMOUNT_PAISE);
    expect(result.status).toBe("created");
  });

  it("propagates error when Razorpay API call fails", async () => {
    mockRazorpayCreate.mockRejectedValueOnce(new Error("Authentication failed"));

    await expect(createRazorpayOrder("rcpt_fail")).rejects.toThrow("Razorpay API error");
  });
});

// ---------------------------------------------------------------------------
// sendOwnerOrderEmail
// ---------------------------------------------------------------------------

describe("sendOwnerOrderEmail", () => {
  beforeEach(() => {
    process.env.PRINT_ORDER_OWNER_EMAIL = "owner@jaybhimaffirma.com";
    process.env.RESEND_API_KEY = "re_test_key";
    vi.stubEnv("NODE_ENV", "test");
  });

  afterEach(() => {
    delete process.env.PRINT_ORDER_OWNER_EMAIL;
    delete process.env.RESEND_API_KEY;
    vi.unstubAllEnvs();
  });

  it("skips sending when owner email is not configured", async () => {
    delete process.env.PRINT_ORDER_OWNER_EMAIL;
    await sendOwnerOrderEmail(makeOrderRow());
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("calls Resend SDK with correct arguments", async () => {
    mockResendSend.mockResolvedValueOnce({ id: "email_sent_1" });

    const order = makeOrderRow();
    await sendOwnerOrderEmail(order);

    expect(mockResendSend).toHaveBeenCalledTimes(1);
    const callArgs = mockResendSend.mock.calls[0][0];
    expect(callArgs.to).toBe("owner@jaybhimaffirma.com");
    expect(callArgs.subject).toContain("sunset-palace");
    expect(callArgs.html).toContain(escapeHtml(order.shipping_name));
  });

  it("does not throw when Resend API fails", async () => {
    mockResendSend.mockRejectedValueOnce(new Error("Resend API error"));
    await expect(sendOwnerOrderEmail(makeOrderRow())).resolves.toBeUndefined();
  });

  it("logs in dev mode instead of sending", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await sendOwnerOrderEmail(makeOrderRow());

    expect(consoleSpy).toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});
