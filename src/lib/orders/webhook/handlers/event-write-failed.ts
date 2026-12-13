import { NextResponse } from "next/server";

/** Log prefix for event writes made by the webhook handlers. */
export const WEBHOOK_SOURCE = "webhook";

/**
 * The answer when a handler could not record its event. Razorpay retries a
 * webhook that answers with an error, so the event is written on a later try.
 */
export function eventWriteFailed(): NextResponse {
  return NextResponse.json({ error: "Event write failed" }, { status: 500 });
}
