import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import { ORDER_AMOUNT_PAISE, ORDER_CURRENCY } from "./constants";
import type { PaymentVerificationPayload } from "./types";
import { toRefundSnapshot, type RazorpayRefundEntity, type RefundSnapshot } from "./refunds/razorpay-refund";

export interface CreateOrderResult {
  id: string;
  amount: number;
  amount_due: number;
  amount_paid: number;
  currency: string;
  status: string;
  receipt: string;
  created_at: number;
}

export interface RefundPaymentInput {
  paymentId: string;
  amountPaise: number;
  /** Our refund row id, so a Razorpay refund can be traced back. */
  receipt: string;
  notes?: Record<string, string>;
}

export interface RefundPaymentResult {
  id: string;
  status: string;
  /** The refund as Razorpay returned it, for the order's history. */
  refund: RefundSnapshot | null;
}

/** The fields of a Razorpay API error (`{ error: { ... } }`) that we keep. */
export interface RazorpayErrorDetails {
  statusCode?: number;
  code?: string;
  description?: string;
  source?: string;
  step?: string;
  reason?: string;
  field?: string;
}

/**
 * A refused Razorpay call. `details` keeps Razorpay's own error fields, so
 * callers can store and show them whatever the error is; the message reads
 * "<prefix>: <code>: <description>".
 */
export class RazorpayApiError extends Error {
  constructor(prefix: string, readonly details: RazorpayErrorDetails) {
    super(`${prefix}: ${summarizeRazorpayError(details)}`);
    this.name = "RazorpayApiError";
  }
}

export interface PaymentGateway {
  createOrder(receipt: string): Promise<CreateOrderResult>;
  /**
   * Asks Razorpay to refund a captured payment. Throws a `RazorpayApiError`
   * if Razorpay refuses or can't be reached.
   */
  refundPayment(input: RefundPaymentInput): Promise<RefundPaymentResult>;
  verifyPayment(payload: PaymentVerificationPayload): boolean;
  verifyWebhook(body: string, signature: string): boolean;
}

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

export class RazorpayGateway implements PaymentGateway {
  private razorpay: Razorpay;
  private keySecret: string;
  private webhookSecret: string;

  constructor(config: RazorpayConfig) {
    this.razorpay = new Razorpay({
      key_id: config.keyId,
      key_secret: config.keySecret,
    });
    this.keySecret = config.keySecret;
    this.webhookSecret = config.webhookSecret;
  }

  async createOrder(receipt: string): Promise<CreateOrderResult> {
    try {
      const order = await this.razorpay.orders.create({
        amount: ORDER_AMOUNT_PAISE,
        currency: ORDER_CURRENCY,
        receipt,
      });
      return {
        id: order.id,
        amount: Number(order.amount),
        amount_due: order.amount_due,
        amount_paid: order.amount_paid,
        currency: order.currency,
        status: order.status,
        receipt: order.receipt || receipt,
        created_at: order.created_at,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Razorpay API error: ${message}`);
    }
  }

  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    try {
      const refund = await this.razorpay.payments.refund(input.paymentId, {
        amount: input.amountPaise,
        receipt: input.receipt,
        notes: input.notes,
      });
      return {
        id: refund.id,
        status: String(refund.status),
        refund: toRefundSnapshot(refund as unknown as RazorpayRefundEntity),
      };
    } catch (err: unknown) {
      throw new RazorpayApiError("Razorpay refund error", toRazorpayErrorDetails(err));
    }
  }

  verifyPayment(payload: PaymentVerificationPayload): boolean {
    if (!this.keySecret) return false;
    const expected = this.hmacSha256(
      `${payload.razorpay_order_id}|${payload.razorpay_payment_id}`,
      this.keySecret,
    );
    return safeCompareHex(expected, payload.razorpay_signature);
  }

  verifyWebhook(body: string, signature: string): boolean {
    if (!this.webhookSecret) return false;
    const expected = this.hmacSha256(body, this.webhookSecret);
    return safeCompareHex(expected, signature);
  }

  private hmacSha256(data: string, secret: string): string {
    return createHmac("sha256", secret).update(data).digest("hex");
  }
}

/**
 * Razorpay's SDK rejects with `{ statusCode, error: { code, description,
 * source, step, reason, field, metadata } }`, not an Error. Keeps every string
 * field it finds, so an error we didn't foresee still carries Razorpay's words.
 * A plain Error (e.g. a network failure) keeps its message as the description.
 */
function toRazorpayErrorDetails(err: unknown): RazorpayErrorDetails {
  if (err instanceof Error) return { description: err.message };
  const raw = err as { statusCode?: unknown; error?: Record<string, unknown> } | null;
  const details: RazorpayErrorDetails = {};
  if (typeof raw?.statusCode === "number") details.statusCode = raw.statusCode;
  for (const key of ["code", "description", "source", "step", "reason", "field"] as const) {
    const value = raw?.error?.[key];
    if (typeof value === "string" && value) details[key] = value;
  }
  if (!details.code && !details.description) details.description = stringify(err);
  return details;
}

function stringify(value: unknown): string {
  if (typeof value !== "object" || value === null) return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function summarizeRazorpayError(details: RazorpayErrorDetails): string {
  const description = details.description ?? "Unknown error";
  return details.code ? `${details.code}: ${description}` : description;
}

function safeCompareHex(expected: string, actual: string): boolean {
  if (!/^[a-f0-9]+$/i.test(expected) || !/^[a-f0-9]+$/i.test(actual)) {
    return false;
  }

  const expectedBuffer = Buffer.from(expected, "hex");
  const actualBuffer = Buffer.from(actual, "hex");

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, actualBuffer);
}

let _gateway: PaymentGateway | null = null;

export function getPaymentGateway(): PaymentGateway {
  if (!_gateway) {
    _gateway = new RazorpayGateway({
      keyId: process.env.RAZORPAY_KEY_ID || "",
      keySecret: process.env.RAZORPAY_KEY_SECRET || "",
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || "",
    });
  }
  return _gateway;
}

export function resetPaymentGateway(): void {
  _gateway = null;
}
