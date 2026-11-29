"use client";
import { useEffect, useState } from "react";
import { data } from "@/lib/data";
import { isIOS, isStandalone } from "@/components/install-prompt";
import { LiquidSwitch } from "@/components/liquid-switch";

type PushState = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";

// Trim stray spaces or quotes pasted into the dashboard (the server does the same).
const VAPID = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
const DISMISS_KEY = "bdap-push-dismissed";

function base64ToBytes(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function detect(): Promise<PushState> {
  if (isIOS() && !isStandalone()) return "ios-install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

/** Asks for push permission at a sensible moment. `variant="settings"` always shows. */
export function PushPrompt({ variant = "banner" }: { variant?: "banner" | "settings" }) {
  const [state, setState] = useState<PushState>("loading");
  const [dismissed, setDismissed] = useState(true);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDismissed(variant === "banner" && localStorage.getItem(DISMISS_KEY) === "1");
    detect().then(setState).catch(() => setState("unsupported"));
  }, [variant]);

  async function enable() {
    setBusy(true);
    setMsg(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      if (VAPID) {
        const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToBytes(VAPID) }));
        const json = sub.toJSON();
        await data.savePushSubscription({ endpoint: sub.endpoint, p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "", userAgent: navigator.userAgent.slice(0, 200) });
        setState("on");
      } else {
        setMsg("Notifications allowed. Push delivery starts once the server's VAPID keys are set.");
        setState("off");
      }
      await reg.showNotification("You're all set 🎉", { body: "Birthday heads-ups will show up here.", icon: "/icons/icon-192.png", badge: "/icons/badge-96.png" });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't turn on notifications.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await data.deletePushSubscription(sub.endpoint).catch(() => {});
        await sub.unsubscribe();
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") return null;
  // On iPhone the app-wide install banner already asks people to install first, so don't add a second prompt.
  if (variant === "banner" && (dismissed || state === "on" || state === "unsupported" || state === "denied" || state === "ios-install")) return null;

  if (variant === "settings" && (state === "on" || state === "off")) {
    const on = target ?? state === "on";
    return (
      <div className="card flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-bold text-plum">Birthday notifications</p>
            <p className={`text-sm font-bold ${on ? "text-ok" : "text-muted"}`}>{on ? "On" : "Off"}</p>
          </div>
          <LiquidSwitch
            checked={on}
            busy={busy}
            label="Birthday notifications"
            onChange={(next) => {
              // Show the new position while the permission prompt is open; snap back if it fails.
              setTarget(next);
              void (next ? enable() : disable()).finally(() => setTarget(null));
            }}
          />
        </div>
        {msg && <p className="text-sm" role="status">{msg}</p>}
      </div>
    );
  }

  const body =
    state === "ios-install" ? (
      <p className="font-bold text-plum">Install bdap first (see App above)</p>
    ) : state === "unsupported" ? (
      <p>Not supported in this browser</p>
    ) : state === "denied" ? (
      <p>Blocked. Allow notifications in browser settings.</p>
    ) : state === "on" ? (
      <p className="font-bold text-ok">✓ Notifications on</p>
    ) : (
      <p className="font-bold text-plum">Get birthday notifications</p>
    );

  return (
    <div className={`card ${variant === "banner" ? "!border-sun !bg-[var(--pill-sun-bg)]" : ""}`}>
      <div className="flex items-start gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" aria-hidden="true" width={34} height={34} className="h-[34px] w-[34px] shrink-0 rounded-[9px]" />
        <div className="min-w-0 flex-1">{body}</div>
      </div>
      {(state === "off" || variant === "banner") && (
        <div className="mt-3 flex flex-wrap gap-2">
        {state === "off" && <button type="button" className="btn btn-sm" disabled={busy} onClick={enable}>{busy ? "Turning on…" : "Turn on notifications"}</button>}
        {variant === "banner" && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => {
              localStorage.setItem(DISMISS_KEY, "1");
              setDismissed(true);
            }}
          >
            Not now
          </button>
        )}
        </div>
      )}
      {msg && <p className="mt-2 text-sm" role="status">{msg}</p>}
    </div>
  );
}
