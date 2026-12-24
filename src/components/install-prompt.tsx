"use client";
// "Add bdap to your home screen" for everyone.
// - Android / Chrome / Edge (desktop too): one tap opens the browser's real install dialog.
// - iPhone / iPad: browsers can't install for you, so the same button shows the 2-step Share guide.
// Hidden once installed (or when opened from the home screen), and for a week after "Not now".

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { dataMode } from "@/lib/data";
import { APP_VERSION_LABEL } from "@/lib/version";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "bdap-install-dismissed-at";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

// The browser fires `beforeinstallprompt` once, early; keep it in a tiny shared store
// so both the banner and the profile page can use it.
let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    deferred = null;
    emit();
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    window.matchMedia("(display-mode: minimal-ui)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    document.referrer.startsWith("android-app://")
  );
}

export function isAndroid() {
  if (typeof navigator === "undefined") return false;
  return /android/i.test(navigator.userAgent);
}

export function isIOS() {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/**
 * Where an iPhone user is viewing bdap. Only Safari, and Chrome/Edge/Firefox on iOS 16.4+, can
 * add to the Home Screen; in-app browsers (Instagram, Facebook, Google app…) can't at all.
 * WhatsApp and Messages open links in a Safari view that looks like Safari but can't either,
 * which the steps mention because it can't be detected.
 */
export type IOSBrowser = "safari" | "other" | "in-app";

export function iosBrowser(): IOSBrowser {
  if (typeof navigator === "undefined") return "safari";
  const ua = navigator.userAgent;
  if (/FBAN|FBAV|Instagram|Line\/|Snapchat|LinkedInApp|Twitter|GSA\/|musical_ly|BytedanceWebview/i.test(ua)) return "in-app";
  if (/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua)) return "other";
  return "safari";
}

/** False on iOS older than 16.4, where web apps can't get notifications. Unknown counts as supported. */
export function iosSupportsPush(): boolean {
  if (typeof navigator === "undefined") return true;
  const m = navigator.userAgent.match(/OS (\d+)[_.](\d+)/);
  if (!m) return true; // iPad in desktop mode doesn't say; assume a current version
  const [major, minor] = [Number(m[1]), Number(m[2])];
  return major > 16 || (major === 16 && minor >= 4);
}

export type InstallMode = "prompt" | "ios" | "installed" | "unavailable";

/** How this device can install bdap, plus a function that does it. */
export function useInstall() {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => (installed || isStandalone() ? "installed" : deferred ? "prompt" : isIOS() ? "ios" : "unavailable"),
    () => "unavailable" as const,
  ) as InstallMode;

  async function install(): Promise<"accepted" | "dismissed" | "ios" | "unavailable"> {
    if (deferred) {
      const ev = deferred;
      await ev.prompt();
      const { outcome } = await ev.userChoice;
      deferred = null;
      if (outcome === "accepted") installed = true;
      emit();
      return outcome;
    }
    return isIOS() ? "ios" : "unavailable";
  }

  return { mode: snapshot, install };
}

function ShareIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline -mt-1">
      <path d="M12 3v12" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
    </svg>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-plum text-xs font-bold text-white">{n}</span>
      <span>{children}</span>
    </li>
  );
}

/** The step-by-step guide for iPhone and iPad, adapted to the browser it's open in. */
export function IOSInstallSteps() {
  const browser = iosBrowser();
  const steps: ReactNode[] = [];
  if (browser === "in-app") steps.push(<>Open in <b>Safari</b></>);
  steps.push(
    <>
      Tap <b>Share</b> <ShareIcon />
    </>,
    <>
      Tap <b>Add to Home Screen</b>
    </>,
    <>Open bdap from your home screen</>,
  );
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-1.5 text-sm">
        {steps.map((s, i) => (
          <Step key={i} n={i + 1}>
            {s}
          </Step>
        ))}
      </ol>
      {!iosSupportsPush() && (
        <p className="rounded-[10px] bg-[var(--pill-sun-bg)] px-3 py-2 text-sm">
          Notifications need <b>iOS 16.4+</b>
        </p>
      )}
    </div>
  );
}

function clearInstallParam() {
  const url = new URL(window.location.href);
  let changed = false;
  if (url.searchParams.has("install")) {
    url.searchParams.delete("install");
    changed = true;
  }
  // Signed-out arrivals carry the intent inside ?next=/rooms?install=1.
  const next = url.searchParams.get("next");
  if (next?.includes("install=1")) {
    const inner = new URL(next, url.origin);
    inner.searchParams.delete("install");
    url.searchParams.set("next", inner.pathname + inner.search);
    changed = true;
  }
  if (changed) window.history.replaceState(window.history.state, "", url.toString());
}

/** True when Chrome confirms this PWA is installed (needs related_applications in the manifest). */
export async function isRelatedAppInstalled(): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string; url?: string }>>;
    };
    if (!nav.getInstalledRelatedApps) return false;
    const apps = await nav.getInstalledRelatedApps();
    return apps.some((a) => a.platform === "webapp");
  } catch {
    return false;
  }
}

/**
 * Open the installed PWA. A web page cannot force-launch the installed app:
 * Chrome decides. Best attempt on Android is a VIEW intent for the in-scope
 * start_url — the installed WebAPK captures links to its scope, so Android
 * routes it to the app; if nothing captures it, the fallback URL loads
 * /rooms in the browser. Must run inside the tap handler where possible.
 */
export function openInstalledApp() {
  const start = new URL("/rooms", window.location.origin);
  if (isAndroid() && !isStandalone()) {
    const fallback = encodeURIComponent(start.toString());
    window.location.href =
      `intent://${start.host}${start.pathname}` +
      `#Intent;scheme=https;action=android.intent.action.VIEW;` +
      `category=android.intent.category.BROWSABLE;S.browser_fallback_url=${fallback};end`;
    return;
  }
  window.location.href = start.toString();
}

function Benefit({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 text-left text-[15px] font-semibold text-ink">
      <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-mint text-sm font-extrabold text-mint-ink">
        ✓
      </span>
      <span>{children}</span>
    </li>
  );
}

/** App-wide banner. Shown to everyone who hasn't installed bdap yet. */
export function InstallBanner() {
  const { mode, install } = useInstall();
  const path = usePathname();
  const params = useSearchParams();
  // Landing "Download now" links here with ?install=1: show at once, bypassing
  // the snooze/delay, even before beforeinstallprompt has fired. Android gets
  // a whole-screen install takeover; iOS keeps the steps sheet, desktop the card.
  const installIntent = params.get("install") === "1" || (params.get("next")?.includes("install=1") ?? false);
  const [intent, setIntent] = useState(false);
  const [visible, setVisible] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [menuHint, setMenuHint] = useState(false);
  // Installed during this visit: keep the takeover up as an "Open bdap"
  // screen instead of closing, so the user lands in the app they just added.
  const [justInstalled, setJustInstalled] = useState(false);
  const [confirmedInstalled, setConfirmedInstalled] = useState(false);
  const dismissed = useRef(false);
  const autoOpenTried = useRef(false);
  const fullscreen = intent && isAndroid() && (mode !== "installed" || justInstalled);

  useEffect(() => {
    if (!installIntent || dismissed.current) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIntent(true);
    if (mode === "installed") {
      clearInstallParam();
      return;
    }
    setVisible(true);
    if (mode === "ios") setShowSteps(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installIntent]);

  useEffect(() => {
    if (mode === "installed") {
      if (intent) clearInstallParam();
      if (justInstalled) {
        // Just installed from the takeover: stay up as the Open screen.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setVisible(true);
        return;
      }
      // Already installed / opened standalone: close and clean the URL.
      setVisible(false);
      return;
    }
    if (intent) {
      // Keep the intent screen open across unavailable -> prompt flips while
      // waiting for beforeinstallprompt; never let it vanish in between.
      if (dismissed.current) return;
      setVisible(true);
      if (mode === "ios") setShowSteps(true);
      return;
    }
    if (mode === "unavailable") {
      setVisible(false);
      return;
    }
    const last = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    if (Date.now() - last < SNOOZE_MS) return;
    // Give the page a moment before asking.
    const t = setTimeout(() => setVisible(true), 2500);
    return () => clearTimeout(t);
  }, [mode, intent, justInstalled]);

  // appinstalled can fire after userChoice resolves; either path flips the
  // takeover to the Installed/Open state.
  useEffect(() => {
    if (!intent) return;
    const onInstalled = () => setJustInstalled(true);
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, [intent]);

  useEffect(() => {
    if (!justInstalled) return;
    let live = true;
    isRelatedAppInstalled().then((ok) => {
      if (live && ok) setConfirmedInstalled(true);
    });
    // One best-effort auto-open; if Chrome keeps us here, the big Open
    // button below does the same inside a fresh tap.
    if (!autoOpenTried.current && isAndroid() && !isStandalone()) {
      autoOpenTried.current = true;
      const t = setTimeout(openInstalledApp, 900);
      return () => {
        live = false;
        clearTimeout(t);
      };
    }
    return () => {
      live = false;
    };
  }, [justInstalled]);

  // If the browser never offers the prompt (in-app browser, already dismissed
  // natively…), stop "preparing" and point at the browser menu instead.
  useEffect(() => {
    if (!fullscreen || mode !== "unavailable" || menuHint) return;
    const t = setTimeout(() => setMenuHint(true), 5000);
    return () => clearTimeout(t);
  }, [fullscreen, mode, menuHint]);

  // Lock page scroll behind the whole-screen takeover.
  useEffect(() => {
    if (!fullscreen || !visible) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [fullscreen, visible]);

  // Never cover the moment someone is unwrapping a gift or reading their wall.
  if (!visible || /\/(surprise|wall)\//.test(path)) return null;

  function dismiss() {
    dismissed.current = true;
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    clearInstallParam();
    setIntent(false);
    setVisible(false);
  }

  async function onInstall() {
    const result = await install();
    if (result === "ios") setShowSteps(true);
    else if (result === "accepted") {
      clearInstallParam();
      // Stay on the takeover, now as Installed -> Open bdap.
      setJustInstalled(true);
      setVisible(true);
    } else if (result === "unavailable") setMenuHint(true);
    // "dismissed" (native dialog cancelled): stay on the takeover so they can
    // tap Install again or Continue in browser.
  }

  if (fullscreen) {
    const preparing = mode === "unavailable" && !menuHint;
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-title"
        className="pop-in fixed inset-0 z-[80] overflow-y-auto bg-bg"
        style={{
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          backgroundImage:
            "radial-gradient(circle at 85% 8%, var(--pill-pink-bg) 0 90px, transparent 91px), radial-gradient(circle at 8% 30%, var(--pill-sun-bg) 0 64px, transparent 65px), radial-gradient(circle at 92% 62%, var(--pill-mint-bg) 0 52px, transparent 53px)",
        }}
      >
        <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-6 py-5">
          <div className="flex items-center justify-between">
            <p className="font-display text-xl font-extrabold text-plum">
              bdap<span className="text-accent">.</span>
            </p>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Close"
              className="grid h-10 w-10 place-items-center rounded-full bg-surface text-muted shadow-pop"
            >
              ✕
            </button>
          </div>

          <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/icons/icon-192.png"
              alt="bdap app icon"
              width={112}
              height={112}
              className="h-28 w-28 rounded-[28px] shadow-pop ring-2 ring-plum"
            />
            <h2 id="install-title" className="mt-7 font-display text-4xl font-extrabold leading-[1.05] text-plum">
              {justInstalled ? "bdap installed 🎉" : "Install bdap"}
            </h2>
            <p className="mt-3 max-w-[300px] text-[15px] leading-relaxed text-muted">
              {justInstalled
                ? "It's on your home screen now. Tap Open bdap to jump straight in."
                : "Never miss a birthday again — secret reminders, surprise walls and gift chip-ins, right from your home screen."}
            </p>
            <ul className="mt-8 flex flex-col gap-3.5">
              {justInstalled ? (
                <>
                  <Benefit>{confirmedInstalled ? "Installed app confirmed on this phone" : "Added to your home screen"}</Benefit>
                  <Benefit>Opens full-screen, no browser bars</Benefit>
                  <Benefit>Secret reminders stay secret</Benefit>
                </>
              ) : (
                <>
                  <Benefit>Secret reminder before every birthday</Benefit>
                  <Benefit>One tap from your home screen</Benefit>
                  <Benefit>Notifications when it matters</Benefit>
                </>
              )}
            </ul>
          </div>

          <div className="flex flex-col items-center gap-3 pb-2">
            {justInstalled ? (
              <p className="text-center text-[13px] text-muted" role="status" aria-live="polite">
                If bdap didn't open by itself, tap below — or use Chrome's <b>Open</b> notification.
              </p>
            ) : preparing ? (
              <p className="flex items-center gap-2 text-[13px] font-semibold text-muted" role="status" aria-live="polite">
                <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-plum" />
                Preparing install…
              </p>
            ) : menuHint && mode === "unavailable" ? (
              <p className="text-center text-[13px] text-muted" role="status" aria-live="polite">
                Tap your browser menu <b>⋮</b> → <b>Install app</b> / <b>Add to Home Screen</b>.
              </p>
            ) : (
              <p className="text-[13px] font-semibold text-muted">Free · No Play Store needed · {APP_VERSION_LABEL}</p>
            )}
            {justInstalled ? (
              <button
                type="button"
                className="btn w-full text-base"
                style={{ minHeight: 56 }}
                onClick={openInstalledApp}
              >
                Open bdap
              </button>
            ) : (
              <button
                type="button"
                className="btn w-full text-base"
                style={{ minHeight: 56 }}
                onClick={onInstall}
                disabled={preparing}
              >
                {preparing ? "Preparing…" : "Install app"}
              </button>
            )}
            <button type="button" onClick={dismiss} className="min-h-11 px-4 text-sm font-semibold text-muted underline underline-offset-4">
              Continue in browser
            </button>
            <p className="text-[11px] text-muted">bdap {APP_VERSION_LABEL} · Updates automatically</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-labelledby="install-title"
      className={`pop-in fixed inset-x-3 z-[45] md:inset-x-auto md:right-5 md:w-[380px] ${dataMode === "mock" ? "bottom-20 md:bottom-5" : "bottom-3 md:bottom-5"}`}
      style={{ marginBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="card flex flex-col gap-3 border-2 border-plum shadow-pop">
        <div className="flex items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-[12px]" />
          <div className="min-w-0 flex-1">
            <p id="install-title" className="font-display text-lg font-extrabold leading-tight text-plum">
              Install bdap
            </p>
            <p className="text-[13px] text-muted">Get birthday notifications</p>
          </div>
          <button type="button" onClick={dismiss} aria-label="Close" className="-mr-1 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2">
            ✕
          </button>
        </div>
        {showSteps && <IOSInstallSteps />}
        {intent && mode === "unavailable" && !menuHint && (
          <p className="text-[13px] text-muted" role="status" aria-live="polite">
            Preparing install… tap Install app — if nothing opens, use your browser menu → Install app / Add to Home Screen.
          </p>
        )}
        {menuHint && (
          <p className="text-[13px] text-muted" role="status" aria-live="polite">
            Use your browser menu → <b>Install app</b> / <b>Add to Home Screen</b>.
          </p>
        )}
        <div className="flex gap-2">
          {!showSteps && (
            <button type="button" className="btn btn-sm flex-1" onClick={onInstall}>
              Install app
            </button>
          )}
          <button type="button" className="btn-secondary btn-sm flex-1" onClick={dismiss}>
            {showSteps ? "Got it" : "Not now"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A permanent "Install the app" card for the profile page. */
export function InstallCard() {
  const { mode, install } = useInstall();
  const [steps, setSteps] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (mode === "installed") return null;
  return (
    <div className="card flex flex-col gap-3">
      <p className="text-sm font-bold text-plum">Install bdap</p>
      {mode === "ios" && <IOSInstallSteps />}
      {mode === "prompt" && (
        <button
          type="button"
          className="btn btn-sm self-start"
          onClick={async () => {
            const r = await install();
            setMsg(r === "accepted" ? "Installed 🎉" : null);
          }}
        >
          Install app
        </button>
      )}
      {mode === "unavailable" && (
        <>
          {!steps && (
            <button type="button" className="btn-secondary btn-sm self-start" onClick={() => setSteps(true)}>
              How to install
            </button>
          )}
          {steps && (
            <p className="text-sm text-muted">
              Browser menu → <b>Install app</b>
            </p>
          )}
        </>
      )}
      {msg && (
        <p className="text-sm font-bold text-ok" role="status">
          {msg}
        </p>
      )}
      {msg && (
        <button type="button" className="btn btn-sm self-start" onClick={openInstalledApp}>
          Open bdap
        </button>
      )}
    </div>
  );
}
