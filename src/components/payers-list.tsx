"use client";
import { useState } from "react";
import { formatRupees } from "@/lib/upi";
import { playPaymentSound } from "@/lib/payment-sound";
import type { Payer } from "@/lib/types";
import { Avatar, ErrorNote } from "./ui";

/**
 * Who paid, for admins. Someone's "I've paid" shows here to confirm: "Received"
 * counts it, "Not received" sends it back. With nothing claimed, "Received"
 * records a payment handed over another way (e.g. cash).
 */
export function PayersList({
  payers,
  split,
  onRecord,
  title = "Who paid",
}: {
  payers: Payer[];
  split: number | null;
  onRecord?: (userId: string, paid: boolean) => Promise<void>;
  title?: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const paidCount = payers.filter((p) => p.paidAt).length;
  const toConfirm = payers.filter((p) => p.claimedAt && !p.paidAt).length;

  async function record(p: Payer, paid: boolean) {
    if (!onRecord) return;
    // A moderator confirming someone's payment; undoing or rejecting stays quiet.
    if (paid && !p.paidAt) playPaymentSound();
    setBusy(p.userId);
    setError(null);
    try {
      await onRecord(p.userId, paid);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="label">{title}</h2>
        <span className="flex gap-1.5">
          {toConfirm > 0 && <span className="pill pill-sun">{toConfirm} to confirm</span>}
          <span className="pill">
            {paidCount}/{payers.length} paid
          </span>
        </span>
      </div>
      <ErrorNote>{error}</ErrorNote>
      <ul className="dashed-list mt-1">
        {payers.map((x) => {
          const amount = formatRupees(x.amount ?? split ?? 0);
          const claimed = Boolean(x.claimedAt && !x.paidAt);
          return (
            <li key={x.userId} className="grid grid-cols-[36px_1fr_auto] items-center gap-2.5 py-2.5">
              <Avatar name={x.fullName} />
              <div className="min-w-0 text-sm font-bold text-ink">
                <span className="block truncate">{x.fullName}</span>
                <small className={`block truncate text-xs ${claimed ? "font-bold text-pill-sun-ink" : "font-normal text-muted"}`}>
                  {x.paidAt ? `Paid ${amount}` : claimed ? `Says they paid ${amount}` : "Not paid yet"}
                </small>
              </div>
              {!onRecord ? (
                <span className={`pill ${x.paidAt ? "pill-mint" : claimed ? "pill-sun" : ""}`}>{x.paidAt ? "✓ Paid" : claimed ? "To confirm" : "Not yet"}</span>
              ) : x.paidAt ? (
                <button
                  type="button"
                  className="btn-ok btn-sm"
                  disabled={busy !== null}
                  aria-label={`${x.fullName} paid. Undo`}
                  onClick={() => record(x, false)}
                >
                  {busy === x.userId ? "…" : "✓ Paid"}
                </button>
              ) : (
                <span className="flex gap-1">
                  {claimed && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={busy !== null}
                      aria-label={`Not received from ${x.fullName}`}
                      onClick={() => record(x, false)}
                    >
                      ✕
                    </button>
                  )}
                  <button
                    type="button"
                    className={claimed ? "btn btn-sm" : "btn-secondary btn-sm"}
                    disabled={busy !== null}
                    aria-label={`Received ${amount} from ${x.fullName}`}
                    onClick={() => record(x, true)}
                  >
                    {busy === x.userId ? "…" : "Received"}
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
