import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackgroundRunner } from "../after-response";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createBackgroundRunner", () => {
  it("only schedules the task; it runs when the scheduler runs it", async () => {
    const scheduled: Array<() => Promise<void>> = [];
    const run = createBackgroundRunner((task) => scheduled.push(task));
    const task = vi.fn().mockResolvedValue(undefined);

    run("Email", task);

    expect(task).not.toHaveBeenCalled();
    await scheduled[0]();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("logs a failed task instead of throwing, and other tasks still run", async () => {
    const scheduled: Array<() => Promise<void>> = [];
    const run = createBackgroundRunner((task) => scheduled.push(task));
    const other = vi.fn().mockResolvedValue(undefined);

    run("Owner email", () => Promise.reject(new Error("resend down")));
    run("Buyer email", other);
    await Promise.all(scheduled.map((task) => task()));

    expect(other).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith("[background] Owner email failed:", expect.any(Error));
  });

  it("runs the task straight away, and logs it, when it can't be scheduled", async () => {
    const run = createBackgroundRunner(() => {
      throw new Error("after() called outside a request");
    });
    const task = vi.fn().mockResolvedValue(undefined);

    expect(() => run("Telegram message", task)).not.toThrow();
    await vi.waitFor(() => expect(task).toHaveBeenCalledTimes(1));
    expect(console.error).toHaveBeenCalledWith(
      "[background] Could not schedule Telegram message; running it now:",
      expect.any(Error),
    );
  });
});
