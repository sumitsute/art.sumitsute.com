export interface CreateOrderInput {
  image_filename: string;
  image_src: string;
  image_title: string;
  shipping: {
    name: string;
    phone: string;
    email: string;
    address: string;
    city: string;
    pincode: string;
  };
}

export interface CreateOrderApiResult {
  razorpay_order_id: string;
  razorpay_key_id: string;
  amount_paise: number;
  currency: string;
  order_db_id: string;
  /** True when the server reopened an open order instead of creating one. */
  reused: boolean;
}

export interface VerifyPaymentInput {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  order_db_id: string;
}

export interface OrderApi {
  createOrder(input: CreateOrderInput): Promise<CreateOrderApiResult>;
  verifyPayment(input: VerifyPaymentInput): Promise<void>;
}

export class HttpOrderApi implements OrderApi {
  async createOrder(input: CreateOrderInput): Promise<CreateOrderApiResult> {
    const res = await fetch("/api/orders/create-razorpay-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });

    const data = await res.json();

    if (!res.ok) {
      const msg = data.error
        ? `${data.error} Please try again.`
        : "Something went wrong. Please try again.";
      throw new Error(msg);
    }

    return {
      razorpay_order_id: data.razorpay_order_id,
      razorpay_key_id: data.razorpay_key_id,
      amount_paise: data.amount_paise,
      currency: data.currency || "INR",
      order_db_id: data.order_db_id,
      reused: data.reused === true,
    };
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<void> {
    const res = await fetch("/api/orders/verify-payment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        razorpay_order_id: input.razorpay_order_id,
        razorpay_payment_id: input.razorpay_payment_id,
        razorpay_signature: input.razorpay_signature,
        order_db_id: input.order_db_id,
      }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const msg = data.error
        ? `${data.error} Please try again.`
        : "Verification failed. Please try again.";
      throw new Error(msg);
    }
  }
}
