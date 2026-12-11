"use client";
/**
 * Persistent IndexedDB offline outbox + Background Sync bridge.
 *
 * When a user edits settings, adds a split, votes, posts a wish, or confirms
 * a payment while offline, the mutation is applied optimistically to the local
 * cache and queued here in IndexedDB (`bdap-offline`).
 *
 * As soon as internet returns—even if the browser/app was closed—the Service
 * Worker wakes up on the `bdap-sync` Background Sync event (or the app flushes
 * on `online` / startup / visibilitychange) and sends queued items to
 * `/api/offline-sync`.
 */
import { useSyncExternalStore } from "react";
import { bumpReadGeneration, clearCache, notifyCacheSubscribers } from "./cache";

const DB_NAME = "bdap-offline";
const DB_VERSION = 1;
const STORE_NAME = "outbox";
export const SYNC_TAG = "bdap-sync";

export type OfflineOpName =
  | "saveProfile"
  | "updateRoom"
  | "addUpiAccount"
  | "updateUpiAccount"
  | "deleteUpiAccount"
  | "decideRequest"
  | "setMemberRole"
  | "removeMember"
  | "setMemberBirthday"
  | "startBirthday"
  | "leaveRoom"
  | "setCelebrationDecision"
  | "setCelebrationDetails"
  | "recordCelebrationPayment"
  | "markPaid"
  | "createPoll"
  | "votePoll"
  | "closePoll"
  | "deletePoll"
  | "requestExpense"
  | "decideExpense"
  | "markExpensePaid"
  | "recordExpensePayment"
  | "closeExpense"
  | "deleteExpense"
  | "addWish"
  | "moveWish"
  | "deleteWish"
  | "markNotificationsRead";

export interface OutboxItem {
  id: string;
  op: OfflineOpName;
  args: Record<string, unknown>;
  /** UI scopes that should pulse/fade while this item awaits sync. */
  scopes: string[];
  createdAt: number;
  /** Temporary ID used for optimistic list items created offline. */
  optimisticId?: string;
}

const listeners = new Set<() => void>();
let items: OutboxItem[] = [];
let initialized = false;
let flushing: Promise<{ synced: number }> | null = null;

function notify() {
  for (const l of listeners) l();
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetAll(): Promise<OutboxItem[]> {
  const db = await openDb();
  if (!db) return items;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = ((req.result as OutboxItem[]) ?? []).sort((a, b) => a.createdAt - b.createdAt);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    } finally {
      db.close();
    }
  });
}

async function idbPut(item: OutboxItem): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });
}

async function idbDelete(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });
}

async function registerBackgroundSync(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const syncReg = reg as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } };
    if (syncReg.sync) {
      await syncReg.sync.register(SYNC_TAG);
    }
  } catch {
    // Background Sync not supported (e.g. Safari/Firefox) — online/visibility flush handles it.
  }
}

export async function initOutbox(): Promise<void> {
  if (initialized) return;
  initialized = true;
  items = await idbGetAll();
  notify();
}

export async function reloadOutboxFromDb(): Promise<void> {
  items = await idbGetAll();
  notify();
}

export async function enqueueOfflineOp(
  op: OfflineOpName,
  args: Record<string, unknown>,
  scopes: string[],
  optimisticId?: string,
): Promise<OutboxItem> {
  const item: OutboxItem = {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    op,
    args,
    scopes,
    createdAt: Date.now(),
    optimisticId,
  };
  items = [...items, item];
  notify();
  await idbPut(item);
  void registerBackgroundSync();
  return item;
}

/** If the user deletes an optimistic item before it ever synced, drop the create op instead. */
export async function cancelOfflineOpByOptimisticId(optimisticId: string): Promise<boolean> {
  const match = items.find((i) => i.optimisticId === optimisticId);
  if (!match) return false;
  items = items.filter((i) => i.id !== match.id);
  notify();
  await idbDelete([match.id]);
  return true;
}

export async function flushOutbox(): Promise<{ synced: number }> {
  if (flushing) return flushing;
  flushing = (async () => {
    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) return { synced: 0 };
      const pending = await idbGetAll();
      items = pending;
      if (pending.length === 0) {
        notify();
        return { synced: 0 };
      }
      const res = await fetch("/api/offline-sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ items: pending }),
      });
      if (!res.ok) return { synced: 0 };
      const body = (await res.json().catch(() => null)) as { results?: { id: string; ok: boolean; permanent?: boolean }[] } | null;
      const results = body?.results ?? [];
      const doneIds = results.filter((r) => r.ok || r.permanent).map((r) => r.id);
      if (doneIds.length > 0) {
        await idbDelete(doneIds);
        const doneSet = new Set(doneIds);
        items = (await idbGetAll()).filter((x) => !doneSet.has(x.id));
        clearCache("data:");
        bumpReadGeneration();
        notify();
        notifyCacheSubscribers();
      }
      return { synced: doneIds.length };
    } catch {
      return { synced: 0 };
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

export function isOfflineLikeError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string; status?: number };
  if (e.name === "AuthRetryableFetchError") return true;
  if (e.status === 0) return true;
  return /failed to fetch|networkerror|network request failed|network error|fetch failed|fetcherror|load failed|timed out|timeout|econnrefused|offline/i.test(
    e.message ?? "",
  );
}

const outboxStore = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  getSnapshot: () => items,
  getServerSnapshot: (): OutboxItem[] => [],
};

export function useOutboxItems(): OutboxItem[] {
  return useSyncExternalStore(outboxStore.subscribe, outboxStore.getSnapshot, outboxStore.getServerSnapshot);
}

/** True when any queued offline operation touches `scope` (or any of `scopes`). */
export function useSyncScope(scope: string | string[]): boolean {
  const list = useOutboxItems();
  const targets = Array.isArray(scope) ? scope : [scope];
  return list.some((item) => item.scopes.some((s) => targets.includes(s)));
}
