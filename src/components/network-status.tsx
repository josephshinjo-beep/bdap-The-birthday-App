"use client";
/**
 * The connection pill under the header.
 *
 * - A request still running after ~700ms shows a small spinner and "Loading…".
 *   Cached reads answer instantly, so normal navigation never flashes it.
 * - Losing the connection swaps it for "No internet. Showing saved data", and
 *   reconnecting shows "Back online" for a moment.
 *
 * The pill never blocks taps (`pointer-events: none`) and is announced politely
 * to screen readers. All timing lives in `@/lib/network-status`.
 */
import { useEffect, useSyncExternalStore } from "react";
import { networkStore, startNetworkTracking } from "@/lib/network-status";
import { OfflineIcon } from "./icons";

export function NetworkStatus() {
  const { online, slow, recovered } = useSyncExternalStore(
    networkStore.subscribe,
    networkStore.getSnapshot,
    networkStore.getServerSnapshot,
  );

  useEffect(() => startNetworkTracking(), []);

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
