import { describe, expect, it } from "vitest";
import { canCancelOrder } from "../cancel-rules";

describe("canCancelOrder", () => {
  it("allows cancel for pending order with no fulfillment", () => {
    const result = canCancelOrder("pending", null);
    expect(result.allowed).toBe(true);
    expect(result.reason).toBeNull();
  });

  it("denies cancel for paid order even before printing starts", () => {
    const result = canCancelOrder("paid", null);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("Paid orders can't be cancelled.");
  });

  it("allows cancel for pending order with null fulfillment", () => {
    const result = canCancelOrder("pending", null);
    expect(result.allowed).toBe(true);
  });

  it("denies cancel for already cancelled order", () => {
    const result = canCancelOrder("cancelled", null);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("Order is already cancelled.");
  });

  it("denies cancel for cancelled with shipped fulfillment", () => {
    const result = canCancelOrder("cancelled", "shipped");
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("Order is already cancelled.");
  });

  it("denies cancel for pending order with shipped fulfillment", () => {
    const result = canCancelOrder("pending", "shipped");
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("shipped");
  });

  it("denies cancel for paid order with delivered fulfillment", () => {
    const result = canCancelOrder("paid", "delivered");
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("delivered");
  });

  it("denies cancel for pending order with undefined fulfillment treated same as null", () => {
    const result = canCancelOrder("pending", undefined);
    expect(result.allowed).toBe(true);
  });
});
