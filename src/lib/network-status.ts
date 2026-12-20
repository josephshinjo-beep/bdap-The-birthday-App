"use client";
/**
 * Global network status for the tiny indicator in `network-status.tsx`.
 *
 * - `online` follows the browser's online/offline events (and `navigator.onLine`
 *   at start), so the app can say "no internet" honestly.
 * - `pending` counts data-layer calls currently in flight. `slow` only turns on
 *   after a request has been running for a while, so cached/instant reads never
 *   flash a spinner.
 * - `recovered` is true briefly after the connection comes back, for a "Back
 *   online" note.
 *
 * All timers live here rather than in React state: the store updates itself and
 * the component just renders a snapshot.
 */
import type { DataApi } from "@/lib/data/api";

/** Long enough that normal app usage never flashes the loading pill. */
const SLOW_MS = 2500;
const RECOVERED_MS = 2600;

export interface NetworkSnapshot {
  online: boolean;
  pending: number;
  slow: boolean;
  recovered: boolean;
}

const SERVER_SNAPSHOT: NetworkSnapshot = { online: true, pending: 0, slow: false, recovered: false };
const listeners = new Set<() => void>();

let snapshot: NetworkSnapshot = SERVER_SNAPSHOT;
let started = false;
let wasOffline = false;
/** Global state for fetch-based online check (populated asynchronously after mount). */
let fetchOnline: boolean | null = null;

let slowTimer: ReturnType<typeof setTimeout> | null = null;
let recoveredTimer: ReturnType<typeof setTimeout> | null = null;

function update(next: Partial<NetworkSnapshot>): void {
  const merged = { ...snapshot, ...next };
  if (
    merged.online === snapshot.online &&
    merged.pending === snapshot.pending &&
    merged.slow === snapshot.slow &&
    merged.recovered === snapshot.recovered
  ) {
    return;
  }
  snapshot = merged;
  for (const listener of listeners) listener();
}

function isOnline(): boolean {
  try {
    if (fetchOnline !== null) return fetchOnline;
    return typeof navigator === "undefined" ? true : navigator.onLine;
  } catch {
    return true;
  }
}

function stopSlow(): void {
  if (slowTimer) clearTimeout(slowTimer);
  slowTimer = null;
  update({ slow: false });
}

function wentOnline(): void {
  update({ online: true });
  if (!wasOffline) return;
  wasOffline = false;
  update({ recovered: true });
  if (recoveredTimer) clearTimeout(recoveredTimer);
  recoveredTimer = setTimeout(() => {
    recoveredTimer = null;
    update({ recovered: false });
  }, RECOVERED_MS);
}

function wentOffline(): void {
  wasOffline = true;
  if (recoveredTimer) {
    clearTimeout(recoveredTimer);
    recoveredTimer = null;
  }
  stopSlow();
  update({ online: false, recovered: false });
}

/** Register the browser listeners once. Safe to call on every mount. */
export function startNetworkTracking(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  if (isOnline()) wentOnline();
  else wentOffline();
  window.addEventListener("online", wentOnline);
  window.addEventListener("offline", wentOffline);
  // Run a lightweight fetch-based connectivity check after a short delay.
  // This corrects false positives/negatives from navigator.onLine in some environments.
  setTimeout(() => {
    fetch('https://httpbin.org/get', { method: 'GET', cache: 'no-store', keepalive: true })
      .then(() => { fetchOnline = true; })
      .catch(() => { fetchOnline = false; })
      .finally(() => {
        // Re-evaluate online state based on the fetch result.
        if (fetchOnline === true && snapshot.online !== true) wentOnline();
        else if (fetchOnline === false && snapshot.online !== false) wentOffline();
      });
  }, 1200);
}

export const networkStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: (): NetworkSnapshot => snapshot,
  getServerSnapshot: (): NetworkSnapshot => SERVER_SNAPSHOT,
};

/** Count a data-layer promise as in flight until it settles. */
export function trackRequest<T>(request: Promise<T>): Promise<T> {
  update({ pending: snapshot.pending + 1 });
  // Start the clock once for the whole batch; more calls shouldn't push it back.
  if (!slowTimer && !snapshot.slow) {
    slowTimer = setTimeout(() => {
      slowTimer = null;
      // Still waiting? Then the connection is genuinely slow.
      if (snapshot.pending > 0 && snapshot.online) update({ slow: true });
    }, SLOW_MS);
  }

  const done = () => {
    update({ pending: Math.max(0, snapshot.pending - 1) });
    if (snapshot.pending === 0) stopSlow();
  };
  request.then(done, done);
  return request;
}

const BACKGROUND_METHODS = new Set(["getSession", "listNotifications", "getPool"]);

/**
 * Wrap the data API so foreground calls are visible to the loading indicator.
 * Background polling/session revalidation stays quiet so the pill doesn't flash.
 */
export function trackDataApi<T extends DataApi>(api: T): T {
  // One wrapper per method, so function identities stay stable across reads
  // (otherwise a dependency array containing `data.someMethod` would churn).
  const wrapped = new Map<PropertyKey, unknown>();
  return new Proxy(api, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== "function") return value;
      let tracked = wrapped.get(prop);
      if (!tracked) {
        const method = value as (...args: unknown[]) => unknown;
        const quiet = typeof prop === "string" && BACKGROUND_METHODS.has(prop);
        tracked = (...args: unknown[]) => {
          const result = method.apply(target, args);
          return !quiet && isPromise(result) ? trackRequest(result) : result;
        };
        wrapped.set(prop, tracked);
      }
      return tracked;
    },
  });
}

function isPromise(value: unknown): value is Promise<unknown> {
  return typeof value === "object" && value !== null && typeof (value as Promise<unknown>).then === "function";
}
