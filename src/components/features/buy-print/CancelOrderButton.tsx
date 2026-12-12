import React, { useState } from "react";

interface CancelOrderButtonProps {
  orderId: string;
  onCancel: (orderId: string) => Promise<{ success?: boolean; error?: string }>;
}

export function CancelOrderButton({ orderId, onCancel }: CancelOrderButtonProps) {
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await onCancel(orderId);
      if (result?.success) {
        setShowConfirm(false);
      } else {
        setError(result?.error || "Couldn't cancel the order. Please try again.");
      }
    } catch {
      setError("Couldn't cancel the order. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (showConfirm) {
    return (
      <div className="mt-2">
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Cancel this order?</span>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
            aria-busy={submitting}
            className="rounded bg-red-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Cancelling…" : "Yes, cancel"}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowConfirm(false);
              setError(null);
            }}
            disabled={submitting}
            className="rounded bg-white/10 px-2 py-0.5 text-xs text-muted-foreground hover:bg-white/20 disabled:opacity-60"
          >
            No
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-1 text-xs text-red-500">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setShowConfirm(true)}
        className="rounded bg-white/10 px-2 py-1 text-xs text-muted-foreground hover:bg-white/20 hover:text-white"
      >
        Cancel Order
      </button>
    </div>
  );
}
