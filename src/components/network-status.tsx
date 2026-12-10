"use client";
/**
 * The connection & app-update pill under the header.
 *
 * - A request still running after ~700ms shows a small spinner and "Loading…".
 *   Cached reads answer instantly, so normal navigation never flashes it.
 * - Losing the connection swaps it for "No internet. Showing saved data", and
 *   reconnecting shows "Back online" for a moment.
 * - When the service worker saves a newer deployed UI version in the
 *   background, shows a dismissible "New version ready · Refresh" pill.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { networkStore, startNetworkTracking } from "@/lib/network-status";
import { OfflineIcon } from "./icons";

export function NetworkStatus() {
  const { online, slow, recovered } = useSyncExternalStore(
    networkStore.subscribe,
    networkStore.getSnapshot,
    networkStore.getServerSnapshot,
  );
  const [updateReady, setUpdateReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => startNetworkTracking(), []);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "BDAP_UPDATE_READY") {
        setUpdateReady(true);
        setDismissed(false);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, []);

  if (!online) {
    return (
      <div className="net-pill net-pill-offline" role="status" aria-live="polite">
        <OfflineIcon className="text-[15px]" />
        <span>No internet. Showing saved data.</span>
      </div>
    );
  }

  if (recovered) {
    return (
      <div className="net-pill net-pill-ok" role="status" aria-live="polite">
        <span aria-hidden="true">✓</span>
        <span>Back online</span>
      </div>
    );
  }

  if (updateReady && !dismissed) {
    return (
      <div className="net-pill net-pill-update" role="status" aria-live="polite">
        <span>New update available</span>
        <button type="button" className="cursor-pointer font-extrabold underline underline-offset-2" onClick={() => window.location.reload()}>
          Install
        </button>
        <button type="button" aria-label="Dismiss update notice" className="ml-0.5 cursor-pointer opacity-70 hover:opacity-100" onClick={() => setDismissed(true)}>
          ✕
        </button>
      </div>
    );
  }

  if (slow) {
    return (
      <div className="net-pill" role="status" aria-live="polite">
        <span className="net-spinner" aria-hidden="true" />
        <span>Loading…</span>
      </div>
    );
  }

  return null;
}
