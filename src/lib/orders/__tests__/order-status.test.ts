import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  canTransition,
  isOrderStatus,
  LATE_PAYMENT_STATUSES,
  PAID_STATUSES,
  REFUND_STATUSES,
} from "../order-status";

const MIGRATION_008 = readFileSync(
  join(process.cwd(), "scripts/migrations/008_order_states_and_expiry.sql"),
  "utf8",
);

/** The SQL between `-- <marker>:begin` and `-- <marker>:end` in migration 008. */
function between(marker: string): string {
  const start = MIGRATION_008.indexOf(`-- ${marker}:begin`);
  const end = MIGRATION_008.indexOf(`-- ${marker}:end`);
  if (start === -1 || end === -1) {
    throw new Error(`Marker block "${marker}" not found in migration 008`);
  }
  return MIGRATION_008.slice(start, end);
}

function arrowsFromCode(): string[] {
  return ORDER_STATUSES.flatMap((from) => ORDER_TRANSITIONS[from].map((to) => `${from}->${to}`)).sort();
}

const ALLOWED = [
  ["pending", "paid"],
  ["pending", "cancelled"],
  ["pending", "expired"],
  ["paid", "printing"],
  ["paid", "refunding"],
  ["printing", "shipped"],
  ["shipped", "delivered"],
  ["cancelled", "refunding"],
  ["expired", "refunding"],
  ["refunding", "refunded"],
] as const;

describe("state map", () => {
  it.each(ALLOWED)("allows %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  it("has no arrows besides the ones in the plan", () => {
    expect(arrowsFromCode()).toEqual(ALLOWED.map(([f, t]) => `${f}->${t}`).sort());
  });

  it.each([
    ["paid", "cancelled"],
    ["paid", "pending"],
    ["shipped", "pending"],
    ["expired", "paid"],
    ["cancelled", "paid"],
    ["pending", "shipped"],
    ["delivered", "refunding"],
    ["refunded", "paid"],
  ] as const)("refuses %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  it("allows staying in the same status", () => {
    for (const status of ORDER_STATUSES) expect(canTransition(status, status)).toBe(true);
  });

  it("ends only at delivered and refunded", () => {
    const ends = ORDER_STATUSES.filter((s) => ORDER_TRANSITIONS[s].length === 0);
    expect(ends).toEqual(["delivered", "refunded"]);
  });

  it("recognises valid status strings", () => {
    expect(isOrderStatus("expired")).toBe(true);
    expect(isOrderStatus("shipping")).toBe(false);
    expect(isOrderStatus(null)).toBe(false);
  });
});

describe("migration 008 matches the code", () => {
  it("allows the same statuses in the check constraint", () => {
    const sqlStatuses = Array.from(between("state-list").matchAll(/'([a-z]+)'/g), (m) => m[1]).sort();
    expect(sqlStatuses).toEqual([...ORDER_STATUSES].sort());
  });

  it("allows the same arrows in the trigger", () => {
    const sqlArrows = Array.from(
      between("state-map").matchAll(/\('([a-z]+)',\s*'([a-z]+)'\)/g),
      (m) => `${m[1]}->${m[2]}`,
    ).sort();
    expect(sqlArrows).toEqual(arrowsFromCode());
  });

  it("defines the 30-minute expiry with an event, but does not schedule it yet (step 6)", () => {
    expect(MIGRATION_008).toContain("interval '30 minutes'");
    expect(MIGRATION_008).toContain("'order.expired'");
    expect(MIGRATION_008).not.toMatch(/cron\.schedule\s*\(/);
  });
});

describe("status groups", () => {
  it("put every status in exactly one group: pending, late payment, paid or refund", () => {
    const groups = [["pending"], LATE_PAYMENT_STATUSES, PAID_STATUSES, REFUND_STATUSES].flat();
    expect([...groups].sort()).toEqual([...ORDER_STATUSES].sort());
  });

  it("only refund a late payment along an arrow of the state map", () => {
    for (const status of LATE_PAYMENT_STATUSES) {
      expect(canTransition(status, "refunding")).toBe(true);
    }
  });
});
