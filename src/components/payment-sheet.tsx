"use client";
// A UPI checkout sheet, Razorpay-style: QR first, then a "Pay by UPI apps"
// dropdown. Payees are personal UPI IDs: GPay/PhonePe/Paytm block prefilled
// link payments to them (UPI Risk Policy), so tapping an app only copies the
// UPI ID and opens the app — paste the ID, enter the amount, PIN. Navi's
// normal prefilled link works, so Navi keeps it. Installed-app detection
// on the web is best-effort only (see detectInstalledApps): detected apps
// are listed first, but nothing is ever hidden on a negative result.
// bdap never handles money; "I've paid" asks a moderator to confirm it.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isIOS } from "./install-prompt";
import { LockIcon } from "./icons";
import { generateBrandedQrDataUrl } from "@/lib/qr-brand";
import { buildUpiLink, formatRupees, openUpiAppLink, UPI_APPS, type UpiApp } from "@/lib/upi";
import { playPaymentSound } from "@/lib/payment-sound";
import { checkContribution } from "@/lib/split";

type Step = "pay" | "sending" | "done";

export interface Payee {
  name: string;
  upiId: string;
  qrImageUrl: string | null;
}


/** Official brand mark, self-hosted in public/upi-icons (CSP img-src 'self'). */
function UpiAppIcon({ app }: { app: UpiApp }) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <span className="pay-app__icon" style={{ background: app.color, color: "#fff" }} aria-hidden="true">
        {app.initial}
      </span>
    );
  return (
    <span className="pay-app__icon" style={{ background: "#fff" }} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={app.icon} alt="" width={34} height={34} loading="lazy" onError={() => setFailed(true)} style={{ width: 34, height: 34, objectFit: "contain" }} />
    </span>
  );
}

/**
 * Best-effort installed UPI app detection (Android Chrome).
 *
 * The web has no PackageManager: a page cannot enumerate installed apps
 * the way a native app can. The only signal is PaymentRequest
 * canMakePayment() for apps that register a payment-method identifier
 * (Google Pay / PhonePe / Paytm). It has false negatives (other browsers,
 * apps without an identifier, identifier changes), so callers must treat
 * "not detected" as "unknown" and never hide apps because of it.
 * Returns detected app ids, or null when detection is unavailable.
 */
async function detectInstalledApps(): Promise<string[] | null> {
  if (typeof window === "undefined" || !("PaymentRequest" in window)) return null;
  const candidates = UPI_APPS.filter((a) => a.paymentMethod);
  const check = async (app: UpiApp): Promise<boolean> => {
    try {
      const req = new PaymentRequest(
        [{ supportedMethods: app.paymentMethod! }],
        { total: { label: "bdap", amount: { currency: "INR", value: "1.00" } } },
      );
      return await Promise.race([
        req.canMakePayment(),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1500)),
      ]);
    } catch {
      return false;
    }
  };
  try {
    const results = await Promise.all(candidates.map(async (a) => ((await check(a)) ? a.id : null)));
    return results.filter((id): id is string => id !== null);
  } catch {
    return null;
  }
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
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [qr, setQr] = useState<string | null>(null);
  const [copiedWhat, setCopiedWhat] = useState<"id" | "amount" | null>(null);
  const [openedApp, setOpenedApp] = useState<UpiApp | null>(null);
  const [returned, setReturned] = useState(false);
  const [lastAppId, setLastAppId] = useState<string | null>(null);
  const [appsOpen, setAppsOpen] = useState(false);
  const [detectedIds, setDetectedIds] = useState<string[] | null>(null);
  const detectRan = useRef(false);
  const firstButton = useRef<HTMLButtonElement>(null);

  const tooLow = minAmount != null && amount != null ? checkContribution(amount, minAmount) : null;
  const link = buildUpiLink({ upiId: payee.upiId, payeeName: payee.name, amount, note });
  // The sheet only renders once opened (after hydration), so reading navigator is safe.
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isAndroid = /Android/i.test(ua);
  const isMobile = isAndroid || isIOS();
  // Dynamic QR with the amount prefilled always wins; the uploaded static QR
  // (no amount) is only a fallback if generation fails.
  const qrSrc = qr ?? payee.qrImageUrl;
  const apps = [...UPI_APPS].sort((a, b) => Number(b.id === lastAppId) - Number(a.id === lastAppId));
  // Detected-installed apps first (only when detection found at least one);
  // the rest stay visible under "More apps" — never hidden (false negatives).
  const detectedApps = detectedIds && detectedIds.length > 0 ? apps.filter((a) => detectedIds.includes(a.id)) : [];
  const moreApps = detectedApps.length > 0 ? apps.filter((a) => !detectedIds!.includes(a.id)) : apps;

  useEffect(() => {
    if (!open) return;
    let live = true;
    generateBrandedQrDataUrl(link)
      .then((u) => live && setQr(u))
      .catch(() => live && setQr(null));
    return () => {
      live = false;
    };
  }, [open, link]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStep("pay");
    setError(null);
    setEditing(false);
    setOpenedApp(null);
    setReturned(false);
    setAppsOpen(false);
    setDetectedIds(null);
    detectRan.current = false;
    try {
      setLastAppId(localStorage.getItem("bdap-upi-app"));
    } catch {
      /* private mode */
    }
    const t = setTimeout(() => firstButton.current?.focus({ preventScroll: true }), 50);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  // Coming back from a UPI app: nudge towards "I've paid".
  useEffect(() => {
    if (!open || !openedApp) return;
    const onVis = () => {
      if (document.visibilityState === "visible") setReturned(true);
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [open, openedApp]);

  if (!open || typeof document === "undefined") return null;

  async function paid() {
    if (tooLow) return setError(tooLow);
    playPaymentSound();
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

  // UPI apps block link payments to personal UPI IDs (the "UPI Risk Policy" message) but
  // allow scanning a QR, including one picked from the gallery. So: save the QR, scan it.
  async function saveQr() {
    if (!qrSrc) return;
    setSaved("saving");
    try {
      const blob = await (await fetch(qrSrc)).blob();
      const file = new File([blob], `pay-${payee.upiId.split("@")[0]}-upi-qr.png`, { type: blob.type || "image/png" });
      // iPhone: downloads go to Files, not Photos, so use the share sheet's "Save Image".
      if (isIOS() && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
      setSaved("saved");
    } catch (e) {
      setSaved(e instanceof Error && e.name === "AbortError" ? "idle" : "failed");
    }
  }

  async function copyText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  async function copy() {
    if (await copyText(payee.upiId)) {
      setCopied(true);
      setCopiedWhat("id");
      setTimeout(() => setCopied(false), 1500);
    }
  }

  async function copyAmount() {
    if (amount == null) return;
    if (await copyText(String(amount))) {
      setCopiedWhat("amount");
      setTimeout(() => setCopiedWhat(null), 1500);
    }
  }

  // Copy the UPI ID only, then just open the app (no prefill — personal IDs
  // get blocked). Navi keeps its working prefilled link. Payer pastes the
  // ID inside the app and enters the amount.
  function openApp(app: UpiApp) {
    if (tooLow) return setError(tooLow);
    // Copy first but navigate synchronously in the tap handler: Chrome only
    // launches intent URLs from a user gesture, and an await/setTimeout
    // loses the gesture and falls back to the Play Store.
    void copyText(payee.upiId);
    setOpenedApp(app);
    setReturned(false);
    try {
      localStorage.setItem("bdap-upi-app", app.id);
    } catch {
      /* private mode */
    }
    window.location.assign(openUpiAppLink(app, link, isAndroid));
  }

  return createPortal(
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
            Paying <b className="text-on-plum">the moderators</b>
          </p>
          <p className="mt-0.5 truncate font-mono text-[13px] text-on-plum">{payee.upiId}</p>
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
              A moderator confirms it once {amount ? formatRupees(amount) : "your payment"} arrives.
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

            <div className="pay-sheet__or">Scan QR to pay</div>
            <div className="flex flex-col items-center gap-3">
              <div className="rounded-md border border-line bg-surface p-2">
                {qrSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qrSrc} alt="UPI QR code" width={200} height={200} className="h-[200px] w-[200px] object-contain" />
                ) : (
                  <div className="h-[200px] w-[200px]" />
                )}
              </div>
              <p className="-mt-1 text-xs font-bold text-muted">{amount ? `Amount prefilled: ${formatRupees(amount)}` : "Enter any amount in your UPI app"}</p>
              <div className="grid w-full grid-cols-2 gap-2">
                <button ref={firstButton} type="button" className="btn" disabled={!qrSrc || saved === "saving"} onClick={saveQr}>
                  {saved === "saving" ? "Saving…" : saved === "saved" ? "Saved ✓" : "Save QR"}
                </button>
                <button type="button" className="btn-secondary" onClick={copy}>
                  {copied && copiedWhat === "id" ? "Copied ✓" : "Copy UPI ID"}
                </button>
                {amount != null && (
                  <button type="button" className="btn-secondary col-span-2" onClick={copyAmount}>
                    {copiedWhat === "amount" ? "Amount copied ✓" : `Copy amount ${formatRupees(amount)}`}
                  </button>
                )}
              </div>
              <p className="text-center text-[13px] text-muted" role="status">
                {saved === "failed"
                  ? "Couldn't save it. Take a screenshot of the QR instead."
                  : "In your UPI app: Scan → pick the QR from gallery."}
              </p>
            </div>

            {isMobile ? (
              <section className="pay-accordion" aria-label="Pay by UPI apps">
                <button
                  type="button"
                  className="pay-accordion__head"
                  aria-expanded={appsOpen}
                  aria-controls="pay-apps-panel"
                  onClick={() => {
                    setAppsOpen((v) => !v);
                    if (!appsOpen && isAndroid && !detectRan.current) {
                      detectRan.current = true;
                      void detectInstalledApps().then(setDetectedIds);
                    }
                  }}
                >
                  <span className="pay-accordion__badge" aria-hidden="true">UPI</span>
                  <span className="pay-accordion__title">
                    Pay by UPI apps
                    <small>{lastAppId ? `Last used: ${apps[0]?.name}` : "Google Pay, PhonePe, Paytm & more"}</small>
                  </span>
                  <span className={`pay-accordion__chev ${appsOpen ? "pay-accordion__chev--open" : ""}`} aria-hidden="true">▾</span>
                </button>
                <div id="pay-apps-panel" className={`pay-accordion__panel ${appsOpen ? "pay-accordion__panel--open" : ""}`}>
                  <div className="pay-accordion__inner">
                    {detectedApps.length > 0 && <p className="pay-apps__group">Installed on this phone</p>}
                    <div className="pay-apps">
                      {(detectedApps.length > 0 ? detectedApps : moreApps).map((app) => (
                        <button
                          key={app.id}
                          type="button"
                          className={`pay-app ${app.id === lastAppId ? "pay-app--last" : ""}`}
                          onClick={() => openApp(app)}
                          aria-label={`Open ${app.name}. Copies the UPI ID first.`}
                        >
                          <UpiAppIcon app={app} />
                          <span className="pay-app__name">{app.name}</span>
                          {detectedApps.includes(app) && <span className="pay-app__tag pay-app__tag--ok">Installed</span>}
                          {app.id === lastAppId && <span className="pay-app__tag">Last used</span>}
                          {app.prefillWorks && <span className="pay-app__tag pay-app__tag--ok">Prefills amount</span>}
                        </button>
                      ))}
                    </div>
                    {detectedApps.length > 0 && moreApps.length > 0 && (
                      <>
                        <p className="pay-apps__group">More apps</p>
                        <div className="pay-apps">
                          {moreApps.map((app) => (
                            <button
                              key={app.id}
                              type="button"
                              className={`pay-app ${app.id === lastAppId ? "pay-app--last" : ""}`}
                              onClick={() => openApp(app)}
                              aria-label={`Open ${app.name}. Copies the UPI ID first.`}
                            >
                              <UpiAppIcon app={app} />
                              <span className="pay-app__name">{app.name}</span>
                              {app.id === lastAppId && <span className="pay-app__tag">Last used</span>}
                              {app.prefillWorks && <span className="pay-app__tag pay-app__tag--ok">Prefills amount</span>}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    <p className="pay-apps__hint" role="status" aria-live="polite">
                      {openedApp
                        ? returned
                          ? `Done paying in ${openedApp.name}? Tap "I've paid" below.`
                          : `UPI ID copied ✓ Paste it in ${openedApp.name}, enter ${amount ? formatRupees(amount) : "the amount"}, pay with PIN.`
                        : `Tap an app — UPI ID copies automatically. Paste it in the app, enter ${amount ? formatRupees(amount) : "the amount"}, pay with PIN.`}
                    </p>
                  </div>
                </div>
              </section>
            ) : (
              <p className="text-center text-[13px] text-muted">
                On your phone you can also pay by UPI apps. Here, scan the QR or copy the UPI ID and amount.
              </p>
            )}

            {error && (
              <p className="text-center text-sm font-bold text-danger" role="alert">
                {error}
              </p>
            )}
            <button type="button" className={`${returned ? "btn" : "btn-secondary"} w-full`} onClick={paid}>
              I&apos;ve paid
            </button>
            <p className="text-center text-xs text-muted">Money goes straight over UPI. A moderator confirms it.</p>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
