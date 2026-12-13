import { describe, expect, it } from "vitest";
import { REUSE_WINDOW_MS, hasSameShipping, pickReusableOrder } from "../order-reuse";
import { NOW, makeOrder as order, minutesAgo, testShipping as shipping } from "./order-fixtures";

describe("hasSameShipping", () => {
  it("matches identical details", () => {
    expect(hasSameShipping(order(), shipping)).toBe(true);
  });

  it.each(["name", "phone", "email", "address", "city", "pincode", "state"] as const)(
    "doesn't match when %s differs",
    (field) => {
      expect(hasSameShipping(order(), { ...shipping, [field]: "different" })).toBe(false);
    },
  );

  it("treats a missing state as empty", () => {
    const { state: _state, ...noState } = shipping;
    expect(hasSameShipping(order({ shipping_state: "" }), noState)).toBe(true);
  });
});

describe("pickReusableOrder", () => {
  it("reuses a pending order with the same details under 20 minutes old", () => {
    expect(pickReusableOrder([order()], shipping, NOW)?.id).toBe("ord-1");
  });

  it("uses a 20-minute window: 30-minute expiry minus the 10-minute countdown", () => {
    expect(REUSE_WINDOW_MS).toBe(20 * 60 * 1000);
    expect(pickReusableOrder([order({ created_at: minutesAgo(19) })], shipping, NOW)).not.toBeNull();
    expect(pickReusableOrder([order({ created_at: minutesAgo(20) })], shipping, NOW)).toBeNull();
    expect(pickReusableOrder([order({ created_at: minutesAgo(29) })], shipping, NOW)).toBeNull();
  });

  it("doesn't reuse when the shipping details changed", () => {
    expect(pickReusableOrder([order()], { ...shipping, pincode: "411002" }, NOW)).toBeNull();
  });

  it.each(["paid", "cancelled", "expired"] as const)("never reuses a %s order", (status) => {
    expect(pickReusableOrder([order({ status })], shipping, NOW)).toBeNull();
  });

  it("doesn't reuse an order made at an old price, currency or size", () => {
    expect(pickReusableOrder([order({ amount_paise: 100 })], shipping, NOW)).toBeNull();
    expect(pickReusableOrder([order({ currency: "USD" })], shipping, NOW)).toBeNull();
    expect(pickReusableOrder([order({ print_size: "8x10 inches" })], shipping, NOW)).toBeNull();
  });

  it("picks the newest of several reusable orders", () => {
    const orders = [
      order({ id: "older", created_at: minutesAgo(15) }),
      order({ id: "newest", created_at: minutesAgo(2) }),
      order({ id: "middle", created_at: minutesAgo(10) }),
    ];
    expect(pickReusableOrder(orders, shipping, NOW)?.id).toBe("newest");
  });

  it("compares times, not timestamp text", () => {
    const orders = [
      order({ id: "utc", created_at: "2026-12-12T11:55:00Z" }), // newer
      order({ id: "ist", created_at: "2026-12-12T17:20:00+05:30" }), // 11:50 UTC, sorts later as text
    ];
    expect(pickReusableOrder(orders, shipping, NOW)?.id).toBe("utc");
  });

  it("returns null when there are no orders", () => {
    expect(pickReusableOrder([], shipping, NOW)).toBeNull();
  });
});
