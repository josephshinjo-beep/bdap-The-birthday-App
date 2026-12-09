"use client";
// "I've paid" for a share (birthday chip-in or class split). Tapping it only asks the
// moderators to confirm; it counts once a moderator marks it received.
import { useState } from "react";
import { playPaymentSound } from "@/lib/payment-sound";
import { ErrorNote } from "./ui";

export function PaidClaim({
  paidAt,
  claimedAt,
  rejectedAt = null,
  onClaim,
}: {
  paidAt: string | null;
  claimedAt: string | null;
  /** A moderator said it didn't arrive: say so above the button. */
  rejectedAt?: string | null;
  /** true: "I've paid"; false: take the claim back (before it's confirmed). */
  onClaim: (paid: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(paid: boolean) {
    if (paid) playPaymentSound();
    setBusy(true);
    setError(null);
    try {
      await onClaim(paid);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      setError(/already_confirmed|already confirmed/i.test(msg) ? "A moderator already confirmed this payment." : msg || "Couldn't save that.");
    } finally {
      setBusy(false);
    }
  }

  if (paidAt) {
    return (
      <p className="pill pill-mint self-center" role="status">
        ✓ Payment confirmed
      </p>
    );
  }
  if (claimedAt) {
    return (
      <div className="flex flex-col items-center gap-1" role="status">
        <p className="pill pill-sun">Waiting for a moderator to confirm</p>
        <button type="button" className="btn-ghost btn-sm !min-h-9 !border-transparent text-[13px]" disabled={busy} onClick={() => run(false)}>
          Undo
        </button>
        <ErrorNote>{error}</ErrorNote>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {rejectedAt && (
        <p className="text-center text-sm font-bold text-danger" role="status">
          Payment not received. Check your UPI app, then pay again.
        </p>
      )}
      <button type="button" className="btn btn-ok" disabled={busy} onClick={() => run(true)}>
        {busy ? "Sending…" : "I've paid"}
      </button>
      <p className="hint text-center">A moderator confirms it.</p>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}
