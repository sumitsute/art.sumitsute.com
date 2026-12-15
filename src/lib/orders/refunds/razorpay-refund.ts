/**
 * The refund entity in Razorpay's `refund.*` webhooks
 * (`payload.refund.entity`). Every field is optional: the payload is read
 * defensively and stored as Razorpay sent it.
 */
export interface RazorpayRefundEntity {
  id?: string;
  entity?: string;
  payment_id?: string;
  /** In paise. */
  amount?: number;
  currency?: string;
  /** `pending`, `processed` or `failed` today; anything else is reported as is. */
  status?: string;
  receipt?: string | null;
  /** Razorpay sends `[]` when there are no notes. */
  notes?: Record<string, unknown> | unknown[];
  speed_requested?: string;
  speed_processed?: string;
  /** The bank's reference for the refund: ARN, RRN or UTR. */
  acquirer_data?: Record<string, unknown> | null;
  batch_id?: string | null;
  created_at?: number;
}

/** What we keep of a Razorpay refund, in event metadata and messages. */
export interface RefundSnapshot {
  id: string;
  payment_id: string | null;
  status: string;
  amount_paise: number | null;
  currency: string | null;
  speed_requested: string | null;
  speed_processed: string | null;
  /** Only the references that are set, e.g. `{ arn: "74836..." }`. */
  acquirer_data: Record<string, string>;
  receipt: string | null;
  notes: Record<string, string>;
  created_at: number | null;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

function stringEntries(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" && entry) entries[key] = entry;
  }
  return entries;
}

/** Reads a refund entity; null when it has no refund id. */
export function toRefundSnapshot(entity: RazorpayRefundEntity | undefined): RefundSnapshot | null {
  const id = text(entity?.id);
  if (!entity || !id) return null;
  return {
    id,
    payment_id: text(entity.payment_id),
    status: text(entity.status) ?? "unknown",
    amount_paise: typeof entity.amount === "number" ? entity.amount : null,
    currency: text(entity.currency),
    speed_requested: text(entity.speed_requested),
    speed_processed: text(entity.speed_processed),
    acquirer_data: stringEntries(entity.acquirer_data),
    receipt: text(entity.receipt),
    notes: stringEntries(entity.notes),
    created_at: typeof entity.created_at === "number" ? entity.created_at : null,
  };
}

/**
 * One line for a message: id, amount, status, speed and the bank's
 * references, e.g. "rfnd_1 · ₹1.00 · processed · speed normal · arn 7483".
 */
export function describeRefund(refund: RefundSnapshot): string {
  const parts = [refund.id];
  if (refund.amount_paise !== null) parts.push(`₹${(refund.amount_paise / 100).toFixed(2)}`);
  parts.push(refund.status);
  const speed = refund.speed_processed ?? refund.speed_requested;
  if (speed) parts.push(`speed ${speed}`);
  for (const [key, value] of Object.entries(refund.acquirer_data)) parts.push(`${key} ${value}`);
  return parts.join(" · ");
}
