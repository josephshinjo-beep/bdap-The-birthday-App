"use client";
/**
 * The signed-in session as an external store, hydrated from the local cache.
 *
 * `useSyncExternalStore` lets the client show a cached profile on the very
 * first paint while the server-rendered HTML keeps its neutral (loading)
 * snapshot, so there is no hydration mismatch and no network wait.
 */
import { readCachedSession, writeCachedSession } from "./cache";
import type { Session } from "./types";

export interface SessionSnapshot {
  session: Session | null;
  loading: boolean;
}

const SERVER_SNAPSHOT: SessionSnapshot = { session: null, loading: true };
const listeners = new Set<() => void>();

let snapshot: SessionSnapshot | null = null;

function current(): SessionSnapshot {
  if (snapshot) return snapshot;
  const cached = readCachedSession();
  // Only skip the loading state on first paint when we have a signed-in cached
  // session. When cached is null/undefined, let Providers' initial refresh()
  // check cookies so OAuth / magic-link logins don't bounce back to /login.
  snapshot = cached ? { session: cached, loading: false } : SERVER_SNAPSHOT;
  return snapshot;
}

function update(next: SessionSnapshot): void {
  if (snapshot && snapshot.session === next.session && snapshot.loading === next.loading) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

export const sessionStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: current,
  getServerSnapshot: (): SessionSnapshot => SERVER_SNAPSHOT,
};

/** Publish a fresh session (also what a reload will read). */
export function publishSession(session: Session | null): void {
  writeCachedSession(session);
  update({ session, loading: false });
}
