"use client";
// Where a payment stands for the person paying: Pay, Waiting for approval, Payment
// confirmed, or Payment not received (Pay again, Contact admin). "full" is a block of its
// own (the surprise page); "compact" sits inside a card (a class split).
import Link from "next/link";
import { useState } from "react";
import { formatRupees } from "@/lib/upi";

export function PayStatus({
  paidAt,
  claimedAt,
  rejectedAt,
  payeeFirst,
  amount,
  onPay,
  onUndo,
  contactHref,
  variant = "full",
}: {
  paidAt: string | null;
  claimedAt: string | null;
  rejectedAt: string | null;
  payeeFirst: string;
  amount: number | null;
  onPay: () => void;
  onUndo: () => Promise<void>;
  contactHref: string;
  variant?: "full" | "compact";
}) {
  const [undoing, setUndoing] = useState(false);
  const money = amount ? formatRupees(amount) : "your payment";
  const box = (tone: string) => (variant === "full" ? `pay-status ${tone}` : `pay-status pay-status--compact ${tone}`);

  if (paidAt) {
    return (
      <div className={box("pay-status--ok")} role="status">
        <b className={variant === "full" ? "font-display text-xl" : "font-bold"}>✓ Payment confirmed</b>
        {variant === "full" && <p className="text-sm">Thank you! {payeeFirst} got your share.</p>}
      </div>
    );
  }
  if (claimedAt) {
    return (
      <div className={box("pay-status--wait")} role="status">
        {variant === "full" && <span className="pay-status__clock" aria-hidden="true" />}
        <b className={variant === "full" ? "font-display text-xl" : "font-bold"}>Waiting for approval</b>
        <p className="text-sm">
          {payeeFirst} confirms it once {money} arrives.
        </p>
        <button
          type="button"
          className="text-[13px] font-bold underline underline-offset-2"
          disabled={undoing}
          onClick={async () => {
            setUndoing(true);
            try {
              await onUndo();
            } finally {
              setUndoing(false);
            }
          }}
        >
          Undo
        </button>
      </div>
    );
  }
  if (rejectedAt) {
    return (
      <div className={box("pay-status--no")} role="status">
        <b className={variant === "full" ? "font-display text-xl" : "font-bold"}>Payment not received</b>
        <p className="text-sm">{payeeFirst} didn&apos;t get it. Check your UPI app, then pay again.</p>
        <button type="button" className={variant === "full" ? "btn w-full" : "btn btn-sm w-full"} onClick={onPay}>
          Pay again
        </button>
        <Link href={contactHref} className="text-xs font-bold underline underline-offset-2">
          Contact admin
        </Link>
      </div>
    );
  }
  if (variant === "compact") {
    return (
      <button type="button" className="btn btn-sm w-full" onClick={onPay}>
        Pay {amount ? formatRupees(amount) : ""}
      </button>
    );
  }
  return (
    <div className="pay-status">
      <span className="text-[13px] text-muted">Your share</span>
      <b className="font-display text-[34px] leading-none text-plum">{amount ? formatRupees(amount) : "Any amount"}</b>
      <button type="button" className="btn mt-1 w-full" onClick={onPay}>
        Pay {amount ? formatRupees(amount) : ""}
      </button>
    </div>
  );
}
