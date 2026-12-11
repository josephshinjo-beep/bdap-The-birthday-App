"use client";
/**
 * Tiny client-side cache for slow (mobile) connections and offline support.
 *
 * Data that barely changes — your own profile, the room you are in, its
 * members and the next birthdays — is kept in `localStorage` so the first
 * paint after a reload does not wait for Supabase.
 *
 * `staleWhileRevalidate` serves any cached copy immediately (0ms) and
 * refreshes silently in the background when past TTL, while `cacheFirst`
 * preserves the synchronous-TTL contract tested by `cache.test.ts`.
 */
import type { Session } from "./types";

/** Bump the version when the shape of a cached value changes. */
const PREFIX = "bdap.cache.v2:";
const SESSION_KEY = `${PREFIX}session`;
const DEFAULT_TTL = 5 * 60_000;
/** Cached profiles are always revalidated at startup; this only bounds how long a copy may sit unused. */
const SESSION_TTL = 30 * 24 * 60 * 60_000;

interface Entry<T> {
  at: number;
  ttl: number;
  /** Only `cacheFirst` / SWR read this: a manual reload starts a new generation. */
  generation?: number;
  data: T;
}

const cacheListeners = new Set<() => void>();
const inflightSWR = new Map<string, Promise<unknown>>();

export function subscribeCache(listener: () => void): () => void {
  cacheListeners.add(listener);
  return () => cacheListeners.delete(listener);
}

export function notifyCacheSubscribers(): void {
  for (const listener of cacheListeners) listener();
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Private mode or blocked storage: just don't cache.
    return null;
  }
}

function readEntry<T>(key: string): Entry<T> | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(PREFIX + key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Entry<T>;
    if (!entry || typeof entry.at !== "number" || typeof entry.ttl !== "number" || !("data" in entry)) return null;
    return entry;
  } catch {
    return null;
  }
}

/** A fresh value, or `undefined` when missing or expired. */
export function readCache<T>(key: string): T | undefined {
  const entry = readEntry<T>(key);
  if (!entry) return undefined;
  if (Date.now() - entry.at > entry.ttl) return undefined;
  return entry.data;
}

/** Any cached value regardless of TTL (used for optimistic updates). */
export function readStaleCache<T>(key: string): T | undefined {
  return readEntry<T>(key)?.data;
}

export function writeCache<T>(key: string, data: T, ttlMs = DEFAULT_TTL): void {
  writeEntry(key, data, ttlMs, readGeneration);
}

/** Update a cached entry in place and notify active views. */
export function patchCache<T>(key: string, updater: (prev: T) => T): boolean {
  const entry = readEntry<T>(key);
  if (!entry) return false;
  writeEntry(key, updater(entry.data), entry.ttl, readGeneration);
  notifyCacheSubscribers();
  return true;
}

/** Update an existing cached entry or create one if missing, and notify active views. */
export function upsertCache<T>(key: string, ttlMs: number, updater: (prev: T | undefined) => T): void {
  const entry = readEntry<T>(key);
  writeEntry(key, updater(entry?.data), entry?.ttl ?? ttlMs, readGeneration);
  notifyCacheSubscribers();
}

/** Update every cached entry whose key starts with `prefix`. */
export function patchCachePrefix<T>(prefix: string, updater: (prev: T, bareKey: string) => T): void {
  const store = storage();
  if (!store) return;
  const full = PREFIX + prefix;
  let changed = false;
  try {
    for (let i = 0; i < store.length; i++) {
      const fullKey = store.key(i);
      if (!fullKey || !fullKey.startsWith(full)) continue;
      const bareKey = fullKey.slice(PREFIX.length);
      const entry = readEntry<T>(bareKey);
      if (!entry) continue;
      writeEntry(bareKey, updater(entry.data, bareKey), entry.ttl, readGeneration);
      changed = true;
    }
  } catch {
    // ignore
  }
  if (changed) notifyCacheSubscribers();
}

/** Bumped by an explicit reload: the next reads ask the server once. */
let readGeneration = 0;

export function bumpReadGeneration(): void {
  readGeneration += 1;
}

function writeEntry<T>(key: string, data: T, ttlMs: number, generation: number): void {
  const store = storage();
  if (!store) return;
  const raw = JSON.stringify({ at: Date.now(), ttl: ttlMs, generation, data } satisfies Entry<T>);
  try {
    store.setItem(PREFIX + key, raw);
  } catch {
    // Quota exceeded: drop expired copies first, then try once more.
    pruneExpired(store);
    try {
      store.setItem(PREFIX + key, raw);
    } catch {
      // Still no room; the app works without the cache.
    }
  }
}

/** Remove our entries whose TTL has passed, without touching the session. */
function pruneExpired(store: Storage): void {
  try {
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (!key || !key.startsWith(PREFIX)) continue;
      try {
        const entry = JSON.parse(store.getItem(key) ?? "") as Entry<unknown>;
        if (typeof entry?.at !== "number" || typeof entry?.ttl !== "number" || Date.now() - entry.at > entry.ttl) {
          store.removeItem(key);
        }
      } catch {
        store.removeItem(key);
      }
    }
  } catch {
    // ignore
  }
}

/** Remove every entry whose key starts with `prefix` (defaults to all). */
export function clearCache(prefix = ""): void {
  const store = storage();
  if (!store) return;
  try {
    const full = PREFIX + prefix;
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key && key.startsWith(full)) store.removeItem(key);
    }
  } catch {
    // ignore
  }
}

/**
 * Cache-first read with a stale fallback:
 * - fresh copy → return it without touching the network
 * - otherwise load, store and return
 * - on failure → return the last copy if there is one, else throw
 */
export async function cacheFirst<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  // A reload (see `bumpReadGeneration`) makes the next call skip the fresh copy
  // while still leaving it available if the network fails.
  const generation = readGeneration;
  const entry = readEntry<T>(key);
  if (entry && Date.now() - entry.at <= entry.ttl && (entry.generation ?? 0) === generation) {
    return entry.data;
  }
  try {
    const value = await load();
    writeEntry(key, value, ttlMs, generation);
    return value;
  } catch (error) {
    if (entry) return entry.data;
    throw error;
  }
}

/**
 * Stale-while-revalidate read:
 * - any cached copy → return it immediately (0ms) so pages feel instant
 * - if past TTL (or generation bumped) and online → refresh quietly in background
 * - if nothing cached → load from network and store
 */
export async function staleWhileRevalidate<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const generation = readGeneration;
  const entry = readEntry<T>(key);
  if (entry) {
    const fresh = Date.now() - entry.at <= entry.ttl && (entry.generation ?? 0) === generation;
    const online = typeof navigator === "undefined" ? true : navigator.onLine;
    if (!fresh && online && !inflightSWR.has(key)) {
      const req = load()
        .then((value) => {
          const prevJson = JSON.stringify(entry.data);
          const nextJson = JSON.stringify(value);
          writeEntry(key, value, ttlMs, generation);
          if (prevJson !== nextJson) notifyCacheSubscribers();
        })
        .catch(() => {})
        .finally(() => {
          inflightSWR.delete(key);
        });
      inflightSWR.set(key, req);
    }
    return entry.data;
  }
  const value = await load();
  writeEntry(key, value, ttlMs, generation);
  return value;
}

// --- the signed-in user's own session -------------------------------------

/** `undefined` = never cached, `null` = signed out, otherwise the session. */
export function readCachedSession(): Session | null | undefined {
  return readCache<Session | null>(SESSION_KEY);
}

export function writeCachedSession(session: Session | null): void {
  writeCache(SESSION_KEY, session, SESSION_TTL);
}

/** The user id used to keep one account's room cache away from another's. */
export function cachedUserId(): string {
  return readCachedSession()?.userId ?? "";
}
