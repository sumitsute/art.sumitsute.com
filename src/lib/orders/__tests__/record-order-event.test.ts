import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordOrderEvent } from "../record-order-event";
import type { InsertEventInput } from "../types";

const DB = {} as SupabaseClient;
const input: InsertEventInput = { order_id: "ord-1", event: "order.cancelled", metadata: { reason: "x" } };

function repoReturning(result: { data: unknown; error: unknown } | Error) {
  return {
    insertEvent: vi.fn().mockImplementation(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("recordOrderEvent", () => {
  it("survives an alert that throws straight away", async () => {
    const repo = repoReturning({ data: null, error: { message: "x" } });
    const alert = {
      notifyEventWriteFailed: vi.fn().mockImplementation(() => {
        throw new Error("not wired");
      }),
    };

    await expect(recordOrderEvent(repo, DB, input, { source: "test", alert })).resolves.toBe(false);
  });

  it("writes the event, waits for it and returns true", async () => {
    const repo = repoReturning({ data: { id: "ev-1" }, error: null });
    const alert = { notifyEventWriteFailed: vi.fn().mockResolvedValue(undefined) };

    await expect(recordOrderEvent(repo, DB, input, { source: "test", alert })).resolves.toBe(true);

    expect(repo.insertEvent).toHaveBeenCalledWith(DB, input);
    expect(alert.notifyEventWriteFailed).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("returns false, logs and alerts the owner when the write fails", async () => {
    const repo = repoReturning({ data: null, error: { message: "db down" } });
    const alert = { notifyEventWriteFailed: vi.fn().mockResolvedValue(undefined) };

    await expect(recordOrderEvent(repo, DB, input, { source: "cancel-order", alert })).resolves.toBe(false);

    expect(console.error).toHaveBeenCalledWith(
      "[cancel-order] Failed to record event:",
      { message: "db down" },
      { order_id: "ord-1", event: "order.cancelled" },
    );
    expect(alert.notifyEventWriteFailed).toHaveBeenCalledWith(input);
  });

  it("treats a thrown error like a failed write, never throwing itself", async () => {
    const repo = repoReturning(new Error("network"));

    await expect(recordOrderEvent(repo, DB, input, { source: "webhook" })).resolves.toBe(false);
    expect(console.error).toHaveBeenCalled();
  });

  it("only logs when no alert is given (webhooks retry instead)", async () => {
    const repo = repoReturning({ data: null, error: { message: "x" } });

    await expect(recordOrderEvent(repo, DB, input, { source: "webhook" })).resolves.toBe(false);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("survives the alert itself failing", async () => {
    const repo = repoReturning({ data: null, error: { message: "x" } });
    const alert = { notifyEventWriteFailed: vi.fn().mockRejectedValue(new Error("telegram down")) };

    await expect(recordOrderEvent(repo, DB, input, { source: "test", alert })).resolves.toBe(false);
    await vi.waitFor(() =>
      expect(console.error).toHaveBeenCalledWith(
        "[test] Failed to send the event-write alert:",
        expect.any(Error),
      ),
    );
  });
});
