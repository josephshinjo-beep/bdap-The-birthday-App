"use client";
import { useEffect, useRef } from "react";

type RenderOptions = {
  sitekey: string;
  theme?: "light" | "dark" | "auto";
  size?: "normal" | "compact" | "flexible";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
};

type TurnstileApi = {
  render: (element: HTMLElement, options: RenderOptions) => string | undefined;
  remove: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

/** Load the Turnstile script once per page, however many widgets exist. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-bdap-turnstile]");
    const script = existing ?? document.createElement("script");
    script.addEventListener("load", () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile missing"))), { once: true });
    script.addEventListener("error", () => reject(new Error("Turnstile blocked")), { once: true });
    if (!existing) {
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.dataset.bdapTurnstile = "true";
      document.head.appendChild(script);
    }
  }).catch((err) => {
    // Let a later click try again (offline, extension, ad blocker).
    loading = null;
    throw err;
  });
  return loading;
}

/** Cloudflare Turnstile box. Calls `onToken` with a token, or null when it expires. */
export function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (token: string | null) => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const handler = useRef(onToken);

  useEffect(() => {
    handler.current = onToken;
  }, [onToken]);

  useEffect(() => {
    let active = true;
    loadTurnstile()
      .then((api) => {
        if (!active || !holder.current || widget.current) return;
        widget.current =
          api.render(holder.current, {
            sitekey: siteKey,
            theme: "auto",
            size: "flexible",
            callback: (token) => handler.current(token),
            "expired-callback": () => handler.current(null),
            "error-callback": () => handler.current(null),
          }) ?? null;
      })
      .catch(() => handler.current(null));
    return () => {
      active = false;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  return <div ref={holder} className="mt-4 min-h-[65px] w-full" />;
}
