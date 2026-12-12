import { describe, expect, it } from "vitest";
import { deriveDisplayStatus } from "../status-display";
import { ORDER_STATUSES } from "../order-status";

describe("deriveDisplayStatus", () => {
  it("has a display for every status", () => {
    for (const status of ORDER_STATUSES) {
      expect(deriveDisplayStatus(status).label, status).toBeTruthy();
    }
  });

  it("gives every status its own label", () => {
    const labels = ORDER_STATUSES.map((s) => deriveDisplayStatus(s).label);
    expect(new Set(labels).size).toBe(ORDER_STATUSES.length);
  });

  it("dims only orders that ended without a print on the way", () => {
    const muted = ORDER_STATUSES.filter((s) => deriveDisplayStatus(s).muted);
    expect(muted).toEqual(["cancelled", "expired", "refunded"]);
  });

  it.each([
    ["pending", "Payment not completed", "yellow"],
    ["paid", "Payment Confirmed", "green"],
    ["printing", "Printing", "green"],
    ["shipped", "Shipped", "blue"],
    ["delivered", "Delivered", "green"],
    ["cancelled", "Order Cancelled", "gray"],
    ["expired", "Order Expired", "gray"],
    ["refunding", "Refund in progress", "blue"],
    ["refunded", "Refunded", "gray"],
  ] as const)("%s shows %s in %s", (status, label, color) => {
    const result = deriveDisplayStatus(status);
    expect(result.label).toBe(label);
    expect(result.color).toBe(color);
  });
});
