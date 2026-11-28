"use client";
// A UPI checkout sheet: payee, amount, "Pay with a UPI app", the QR, and "I've paid".
// bdap never handles money: the UPI app pays the payee directly, and "I've paid" asks
// a moderator to confirm it. After that the sheet shows a short submitted state and closes.
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { LockIcon } from "./icons";
import { buildUpiLink, formatRupees } from "@/lib/upi";
import { checkContribution } from "@/lib/split";
import { BRAND } from "@/styles/brand-colors";

type Step = "pay" | "sending" | "done";

export interface Payee {
  name: string;
  upiId: string;
  qrImageUrl: string | null;
}

export function PaymentSheet({
  open,
  onClose,
  payee,
  purpose,
  note,
  amount,
  minAmount,
  editable,
  onAmount,
  onPaid,
}: {
  open: boolean;
  onClose: () => void;
  payee: Payee;
  /** e.g. "Your share for Riya's birthday" */
  purpose: string;
  /** The note the UPI app shows, e.g. "Riya birthday" */
  note: string;
  amount: number | null;
  /** The equal share: you can give more, not less. */
  minAmount: number | null;
  editable: boolean;
  onAmount: (v: number | null) => void;
  /** "I've paid": record the claim. Throws with a message on failure. */
  onPaid: () => Promise<void>;
}) {
  const [step, setStep] = useState<Step>("pay");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const firstButton = useRef<HTMLAnchorElement>(null);

  const tooLow = minAmount != null && amount != null ? checkContribution(amount, minAmount) : null;
  const link = buildUpiLink({ upiId: payee.upiId, payeeName: payee.name, amount, note });
  const qrSrc = payee.qrImageUrl ?? qr;

  useEffect(() => {
    if (!open || payee.qrImageUrl) return;
    let live = true;
    QRCode.toDataURL(link, { margin: 1, width: 480, errorCorrectionLevel: "M", color: { dark: BRAND.ink, light: BRAND.surface } })
      .then((u) => live && setQr(u))
      .catch(() => live && setQr(null));
    return () => {
      live = false;
    };
  }, [open, link, payee.qrImageUrl]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStep("pay");
    setError(null);
    setEditing(false);
    const t = setTimeout(() => firstButton.current?.focus(), 50);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.documentElement.style.overflow = "hidden";
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  async function paid() {
    if (tooLow) return setError(tooLow);
    setError(null);
    setStep("sending");
    try {
      await Promise.all([onPaid(), new Promise((r) => setTimeout(r, 900))]);
      setStep("done");
      setTimeout(onClose, 2200);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send it. Try again.");
      setStep("pay");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(payee.upiId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the ID is still on screen */
    }
  }

  return (
    <div className="pay-scrim" onClick={() => step !== "sending" && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="pay-title" className="pay-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="pay-sheet__head">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[13px] font-bold">
              <LockIcon /> UPI payment
            </span>
            {step !== "sending" && (
              <button type="button" className="pay-sheet__close" aria-label="Close" onClick={onClose}>
                ✕
              </button>
            )}
          </div>
          <p id="pay-title" className="mt-3 text-sm text-plum-soft">
            Paying <b className="text-on-plum">{payee.name}</b>
          </p>
          <p className="mt-0.5 flex items-center gap-2">
            <span className="truncate font-mono text-[13px] text-on-plum">{payee.upiId}</span>
            <button type="button" className="pay-sheet__copy" onClick={copy}>
              {copied ? "Copied" : "Copy"}
            </button>
          </p>
        </header>

        {step === "done" ? (
          <div className="pay-sheet__done" role="status">
            <span className="pay-sheet__tick" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            </span>
            <b className="font-display text-xl text-plum">Sent for approval</b>
            <p className="max-w-[28ch] text-center text-sm text-muted">
              {payee.name.split(" ")[0]} confirms it once {amount ? formatRupees(amount) : "your payment"} arrives.
            </p>
          </div>
        ) : step === "sending" ? (
          <div className="pay-sheet__done" role="status">
            <span className="pay-sheet__spinner" aria-hidden="true" />
            <b className="text-plum">Submitting…</b>
          </div>
        ) : (
          <div className="pay-sheet__body">
            <div className="text-center">
              <p className="font-display text-[40px] font-extrabold leading-none text-plum">{amount ? formatRupees(amount) : "Any amount"}</p>
              <p className="mt-1 text-[13px] text-muted">{purpose}</p>
              {editable && !editing && (
                <button type="button" className="mt-1 text-[13px] font-bold text-plum underline underline-offset-2" onClick={() => setEditing(true)}>
                  Change amount
                </button>
              )}
              {editing && (
                <div className="mx-auto mt-2 max-w-[200px]">
                  <label htmlFor="pay-sheet-amount" className="sr-only">
                    Amount in rupees
                  </label>
                  <input
                    id="pay-sheet-amount"
                    className="field text-center"
                    type="number"
                    inputMode="numeric"
                    min={minAmount ?? 1}
                    max={100000}
                    value={amount ?? ""}
                    aria-invalid={tooLow ? true : undefined}
                    onChange={(e) => onAmount(e.target.value === "" ? null : Math.max(1, Math.round(Number(e.target.value))))}
                  />
                  {minAmount != null && <p className="hint mt-1">At least {formatRupees(minAmount)}</p>}
                </div>
              )}
            </div>

            <a
              ref={firstButton}
              href={tooLow ? undefined : link}
              aria-disabled={tooLow ? true : undefined}
              className={`btn w-full ${tooLow ? "pointer-events-none opacity-50" : ""}`}
            >
              Pay {amount ? formatRupees(amount) : ""} with a UPI app
            </a>
            <p className="-mt-2 text-center text-xs text-muted">Works with GPay, PhonePe, Paytm and BHIM</p>

            <div className="pay-sheet__or">or scan the QR</div>
            <div className="mx-auto rounded-md border border-line bg-surface p-2">
              {qrSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qrSrc} alt={`UPI QR code to pay ${payee.name}`} width={168} height={168} className="h-[168px] w-[168px] object-contain" />
              ) : (
                <div className="h-[168px] w-[168px]" />
              )}
            </div>

            {error && (
              <p className="text-center text-sm font-bold text-danger" role="alert">
                {error}
              </p>
            )}
            <button type="button" className="btn-secondary w-full" onClick={paid}>
              I&apos;ve paid
            </button>
            <p className="text-center text-xs text-muted">Money goes straight to {payee.name.split(" ")[0]} over UPI. A moderator confirms it.</p>
          </div>
        )}
      </div>
    </div>
  );
}
