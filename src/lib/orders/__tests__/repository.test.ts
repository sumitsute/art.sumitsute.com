import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { OrderRepository } from "../repository";

/**
 * A stand-in for the Supabase query builder: records every call in the chain
 * and resolves to `result` when awaited, so tests can check which filters a
 * query really applies.
 */
function fakeSupabase(...results: Array<{ data: unknown; error: unknown }>) {
  const calls: Array<[string, ...unknown[]]> = [];
  let next = 0;
  const chain: Record<string, unknown> = {};
  for (const method of ["from", "select", "insert", "update", "eq", "in", "order", "single", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  // Each awaited query resolves to the next result; the last one repeats.
  chain.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(results[Math.min(next++, results.length - 1)]).then(resolve);
  return { client: chain as unknown as SupabaseClient, calls };
}

type Call = [string, ...unknown[]];

/** The query's filters, sorted so tests don't depend on the order they're chained in. */
const filters = (calls: Call[]) =>
  calls
    .filter(([method]) => method === "eq" || method === "in")
    .map((call) => JSON.stringify(call))
    .sort();

const sorted = (expected: Call[]) => expected.map((call) => JSON.stringify(call)).sort();

describe("OrderRepository.findPendingByUserAndImage", () => {
  it("reads only this buyer's pending orders for the image, newest first", async () => {
    const { client, calls } = fakeSupabase({ data: [{ id: "a" }], error: null });

    const result = await OrderRepository.findPendingByUserAndImage(client, "user-1", "photo.webp");

    expect(result).toEqual({ data: [{ id: "a" }], error: null });
    expect(calls[0]).toEqual(["from", "orders"]);
    expect(filters(calls)).toEqual(sorted([
      ["eq", "user_id", "user-1"],
      ["eq", "image_filename", "photo.webp"],
      ["eq", "status", "pending"],
    ]));
    expect(calls).toContainEqual(["order", "created_at", { ascending: false }]);
  });

  it("returns an empty list with the error when the query fails", async () => {
    const { client } = fakeSupabase({ data: null, error: { message: "down" } });
    expect(await OrderRepository.findPendingByUserAndImage(client, "user-1", "x")).toEqual({
      data: [],
      error: { message: "down" },
    });
  });
});

describe("OrderRepository.cancelPendingByIds", () => {
  it("cancels only the listed orders that are this buyer's and still pending", async () => {
    const { client, calls } = fakeSupabase({ data: [{ id: "a" }], error: null });

    const result = await OrderRepository.cancelPendingByIds(client, "user-1", ["a", "b"]);

    expect(result.data).toEqual([{ id: "a" }]);
    const update = calls.find(([method]) => method === "update");
    expect(update?.[1]).toMatchObject({ status: "cancelled", cancelled_at: expect.any(String) });
    expect(filters(calls)).toEqual(sorted([
      ["eq", "user_id", "user-1"],
      ["eq", "status", "pending"],
      ["in", "id", ["a", "b"]],
    ]));
    expect(calls).toContainEqual(["select", "*"]);
  });

  it("doesn't touch the database for an empty list", async () => {
    const { client, calls } = fakeSupabase({ data: [], error: null });
    expect(await OrderRepository.cancelPendingByIds(client, "user-1", [])).toEqual({ data: [], error: null });
    expect(calls).toEqual([]);
  });
});

describe("OrderRepository.insertEvent", () => {
  it("writes the event with empty metadata by default", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "ev-1" }, error: null });

    const result = await OrderRepository.insertEvent(client, { order_id: "o-1", event: "order.created" });

    expect(result).toEqual({ data: { id: "ev-1" }, error: null });
    expect(calls[0]).toEqual(["from", "order_events"]);
    expect(calls).toContainEqual(["insert", { order_id: "o-1", event: "order.created", metadata: {} }]);
  });

  it("returns the error instead of throwing", async () => {
    const { client } = fakeSupabase({ data: null, error: { message: "denied" } });
    expect(await OrderRepository.insertEvent(client, { order_id: "o-1", event: "x" })).toEqual({
      data: null,
      error: { message: "denied" },
    });
  });
});

describe("OrderRepository.updateToCancelled", () => {
  it("only cancels a pending order", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "o-1" }, error: null });

    await OrderRepository.updateToCancelled(client, "o-1");

    expect(filters(calls)).toEqual(sorted([
      ["eq", "id", "o-1"],
      ["eq", "status", "pending"],
    ]));
  });
});

describe("OrderRepository.updateToRefunded", () => {
  it("only moves a refunding order to refunded", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "o-1", status: "refunded" }, error: null });

    const result = await OrderRepository.updateToRefunded(client, "o-1");

    expect(result).toEqual({ data: { id: "o-1", status: "refunded" }, error: null });
    expect(calls).toContainEqual(["update", { status: "refunded" }]);
    expect(filters(calls)).toEqual(sorted([
      ["eq", "id", "o-1"],
      ["eq", "status", "refunding"],
    ]));
  });

  it("returns null when the order was no longer refunding", async () => {
    const { client } = fakeSupabase({ data: null, error: null });
    expect(await OrderRepository.updateToRefunded(client, "o-1")).toEqual({ data: null, error: null });
  });
});

describe("OrderRepository.findEventByMetadataKey", () => {
  it("looks the event up by one metadata key", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "ev-1" }, error: null });

    const result = await OrderRepository.findEventByMetadataKey(client, "webhook_event_id", "evt_1");

    expect(result).toEqual({ id: "ev-1" });
    expect(calls[0]).toEqual(["from", "order_events"]);
    expect(filters(calls)).toEqual(sorted([["eq", "metadata->>webhook_event_id", "evt_1"]]));
  });

  it("returns null when nothing matches or the query fails", async () => {
    expect(
      await OrderRepository.findEventByMetadataKey(fakeSupabase({ data: null, error: null }).client, "k", "v"),
    ).toBeNull();
    expect(
      await OrderRepository.findEventByMetadataKey(
        fakeSupabase({ data: { id: "ev-1" }, error: { message: "down" } }).client,
        "k",
        "v",
      ),
    ).toBeNull();
  });
});

describe("OrderRepository.updateToPaid", () => {
  const input = { orderId: "o-1", paymentId: "pay_1", signature: "sig", paidAt: "2026-12-13T00:00:00Z" };

  it("marks only a pending order paid, with the payment details", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "o-1", status: "paid" }, error: null });

    const result = await OrderRepository.updateToPaid(client, input);

    expect(result).toEqual({ data: { id: "o-1", status: "paid" }, error: null });
    const update = calls.find(([method]) => method === "update");
    expect(update?.[1]).toEqual({
      status: "paid",
      paid_at: input.paidAt,
      razorpay_payment_id: "pay_1",
      razorpay_signature: "sig",
    });
    expect(filters(calls)).toEqual(sorted([
      ["eq", "id", "o-1"],
      ["eq", "status", "pending"],
    ]));
  });

  it("doesn't overwrite the payment details the webhook doesn't have", async () => {
    const { client, calls } = fakeSupabase({ data: { id: "o-1" }, error: null });

    await OrderRepository.updateToPaid(client, { ...input, paymentId: "", signature: "" });

    const update = calls.find(([method]) => method === "update");
    expect(update?.[1]).toEqual({ status: "paid", paid_at: input.paidAt });
  });

  it("reports raceRecovered when no pending row matched but the order is already paid", async () => {
    const { client } = fakeSupabase(
      { data: null, error: { code: "PGRST116" } },
      { data: { id: "o-1", status: "paid" }, error: null },
    );

    expect(await OrderRepository.updateToPaid(client, input)).toEqual({
      data: { id: "o-1", status: "paid" },
      error: null,
      raceRecovered: true,
    });
  });

  it("returns the error when no pending row matched and the order isn't paid", async () => {
    const { client } = fakeSupabase(
      { data: null, error: { code: "PGRST116" } },
      { data: { id: "o-1", status: "cancelled" }, error: null },
    );

    expect(await OrderRepository.updateToPaid(client, input)).toEqual({
      data: null,
      error: { code: "PGRST116" },
    });
  });
});
