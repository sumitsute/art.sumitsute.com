import type { OrderStatus } from "./order-status";

export interface ShippingFields {
  name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  pincode: string;
  state?: string;
}

export interface PendingOrder {
  user_id: string;
  image_filename: string;
  image_src: string;
  image_title: string | null;
  amount_paise: number;
  currency: string;
  print_size: string;
  razorpay_order_id: string;
  shipping_name: string;
  shipping_phone: string;
  shipping_email: string;
  shipping_address: string;
  shipping_city: string;
  shipping_pincode: string;
  shipping_state: string;
}

export interface OrderRow {
  id: string;
  user_id: string;
  image_filename: string;
  image_src: string;
  image_title: string | null;
  amount_paise: number;
  currency: string;
  print_size: string;
  razorpay_order_id: string;
  razorpay_payment_id: string | null;
  razorpay_signature: string | null;
  status: OrderStatus;
  paid_at: string | null;
  shipping_name: string;
  shipping_phone: string;
  shipping_email: string;
  shipping_address: string;
  shipping_city: string;
  shipping_pincode: string;
  shipping_state: string;
  tracking_company: string | null;
  tracking_url: string | null;
  tracking_number: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderEventRow {
  id: string;
  order_id: string;
  event: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface InsertEventInput {
  order_id: string;
  event: string;
  metadata?: Record<string, unknown>;
}

export interface CancellationRules {
  allowed: boolean;
  reason: string | null;
}

/** What POST /api/orders/create-razorpay-order returns on success. */
export interface CreateOrderResponse {
  success: true;
  razorpay_key_id: string;
  razorpay_order_id: string;
  amount_paise: number;
  currency: string;
  order_db_id: string;
  image_title: string;
  /** True when an open order was reopened instead of creating a new one. */
  reused: boolean;
}

export interface PaymentVerificationPayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface OrderView {
  id: string;
  imageFilename: string;
  amountPaise: number;
  printSize: string;
  status: OrderStatus;
  trackingNumber: string | null;
  trackingUrl: string | null;
  trackingCompany: string | null;
  createdAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
}
