import { describe, expect, it } from "vitest";
import { canCancelOrder } from "../cancel-rules";
import { ORDER_STATUSES, ORDER_TRANSITIONS } from "../order-status";

describe("canCancelOrder", () => {
  it("allows cancel only for pending orders", () => {
    const allowed = ORDER_STATUSES.filter((s) => canCancelOrder(s).allowed);
    expect(allowed).toEqual(["pending"]);
  });

  it("agrees with the state map's arrows to cancelled", () => {
    for (const status of ORDER_STATUSES) {
      expect(canCancelOrder(status).allowed, status).toBe(ORDER_TRANSITIONS[status].includes("cancelled"));
    }
  });

  it("gives no reason when cancel is allowed", () => {
    expect(canCancelOrder("pending").reason).toBeNull();
  });

  it("gives a reason for every status that can't be cancelled", () => {
    for (const status of ORDER_STATUSES.filter((s) => s !== "pending")) {
      expect(canCancelOrder(status).reason, status).toEqual(expect.any(String));
    }
  });

  it("denies cancel for paid order even before printing starts", () => {
    expect(canCancelOrder("paid")).toEqual({
      allowed: false,
      reason: "Paid orders can't be cancelled.",
    });
  });

  it("treats printing like paid", () => {
    expect(canCancelOrder("printing").reason).toBe("Paid orders can't be cancelled.");
  });

  it("denies cancel for already cancelled order", () => {
    expect(canCancelOrder("cancelled").reason).toBe("Order is already cancelled.");
  });

  it("denies cancel for expired order", () => {
    expect(canCancelOrder("expired").reason).toBe("Order has expired.");
  });

  it.each(["shipped", "delivered"] as const)("names the %s state in the reason", (status) => {
    expect(canCancelOrder(status).reason).toContain(status);
  });

  it.each(["refunding", "refunded"] as const)("denies cancel while %s", (status) => {
    expect(canCancelOrder(status).reason).toBe("Order is being refunded.");
  });
});
