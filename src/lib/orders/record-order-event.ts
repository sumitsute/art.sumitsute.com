import type { SupabaseClient } from "@supabase/supabase-js";
import type { IOrderRepository } from "./contracts/IOrderRepository";
import type { IOrderNotifier } from "./contracts/IOrderNotifier";
import type { InsertEventInput } from "./types";

interface RecordOrderEventOptions {
  /** Log prefix, e.g. "cancel-order" or "webhook". */
  source: string;
  /**
   * Who to tell when the write fails. Every caller passes the order notifier
   * so the owner hears about the gap on Telegram. Webhook handlers also answer
   * with an error so Razorpay retries; each failed retry alerts again.
   */
  alert?: Pick<IOrderNotifier, "notifyEventWriteFailed">;
}

/**
 * Writes one order event and waits for it, so every status change is logged
 * before the caller answers. Never throws: a failed
 * write is logged (and, with `alert`, sent to the owner) and reported as false,
 * so each caller decides what a lost event means for it.
 */
export async function recordOrderEvent(
  repo: Pick<IOrderRepository, "insertEvent">,
  supabase: SupabaseClient,
  input: InsertEventInput,
  { source, alert }: RecordOrderEventOptions,
): Promise<boolean> {
  let error: unknown;
  try {
    ({ error } = await repo.insertEvent(supabase, input));
  } catch (thrown) {
    error = thrown;
  }

  if (!error) return true;

  console.error(`[${source}] Failed to record event:`, error, {
    order_id: input.order_id,
    event: input.event,
  });
  if (alert) {
    const alertFailed = (err: unknown) =>
      console.error(`[${source}] Failed to send the event-write alert:`, err);
    try {
      void Promise.resolve(alert.notifyEventWriteFailed(input)).catch(alertFailed);
    } catch (err) {
      alertFailed(err);
    }
  }
  return false;
}
