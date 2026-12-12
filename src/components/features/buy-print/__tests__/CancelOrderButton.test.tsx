import React from "react";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CancelOrderButton } from "../CancelOrderButton";

afterEach(() => cleanup());

function openConfirm() {
  fireEvent.click(screen.getByRole("button", { name: "Cancel Order" }));
}

describe("CancelOrderButton", () => {
  it("asks for confirmation before cancelling", () => {
    const onCancel = vi.fn();
    render(<CancelOrderButton orderId="ord-1" onCancel={onCancel} />);
    openConfirm();
    expect(screen.getByText("Cancel this order?")).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("disables the button and calls onCancel once while a cancel is in flight", async () => {
    let resolve!: (v: { success: boolean }) => void;
    const onCancel = vi.fn(() => new Promise<{ success: boolean }>((r) => (resolve = r)));
    render(<CancelOrderButton orderId="ord-1" onCancel={onCancel} />);
    openConfirm();

    const confirm = screen.getByRole("button", { name: "Yes, cancel" });
    fireEvent.click(confirm);
    const busy = await screen.findByRole("button", { name: "Cancelling…" });
    expect(busy).toBeDisabled();
    fireEvent.click(busy);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledWith("ord-1");

    resolve({ success: true });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel Order" })).toBeInTheDocument(),
    );
  });

  it("shows the server's error and stays in the confirm state when cancel fails", async () => {
    const onCancel = vi.fn().mockResolvedValue({ success: false, error: "Failed to cancel order." });
    render(<CancelOrderButton orderId="ord-1" onCancel={onCancel} />);
    openConfirm();
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to cancel order.");
    expect(screen.getByRole("button", { name: "Yes, cancel" })).toBeEnabled();
  });

  it("shows a fallback error when onCancel throws", async () => {
    const onCancel = vi.fn().mockRejectedValue(new Error("boom"));
    render(<CancelOrderButton orderId="ord-1" onCancel={onCancel} />);
    openConfirm();
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't cancel the order.");
  });
});
