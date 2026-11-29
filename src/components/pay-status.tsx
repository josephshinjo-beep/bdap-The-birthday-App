"use client";
// Where a payment stands for the person paying: Pay, Waiting for approval, Payment
// confirmed, or Payment not received (Pay again, Contact admin). "full" is a block of its
// own (the surprise page); "compact" sits inside a card (a class split).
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
  onContact,
  variant = "full",
}: {
  paidAt: string | null;
  claimedAt: string | null;
  rejectedAt: string | null;
  payeeFirst: string;
  amount: number | null;
  onPay: () => void;
  onUndo: () => Promise<void>;
  /** Tell the moderators; resolves with who was told. */
  onContact: () => Promise<string[]>;
  variant?: "full" | "compact";
}) {
  const [undoing, setUndoing] = useState(false);
  const [contact, setContact] = useState<{ state: "idle" | "sending" | "sent" | "error"; names?: string[] }>({ state: "idle" });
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
        {contact.state === "sent" ? (
          <p className="text-xs font-bold" role="status">
            {contact.names?.length ? `Sent to ${listNames(contact.names)}. They'll check your payment.` : "Sent to the moderators."}
          </p>
        ) : (
          <button
            type="button"
            className="text-xs font-bold underline underline-offset-2"
            disabled={contact.state === "sending"}
            onClick={async () => {
              setContact({ state: "sending" });
              try {
                setContact({ state: "sent", names: await onContact() });
              } catch {
                setContact({ state: "error" });
              }
            }}
          >
            {contact.state === "sending" ? "Sending…" : contact.state === "error" ? "Couldn't send. Try again" : "Contact admin"}
          </button>
        )}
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

function listNames(names: string[]) {
  return names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
