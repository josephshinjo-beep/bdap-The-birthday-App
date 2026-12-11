import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bumpReadGeneration,
  cacheFirst,
  cachedUserId,
  clearCache,
  readCache,
  readCachedSession,
  upsertCache,
  writeCache,
  writeCachedSession,
} from "./cache";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("writeCache / readCache", () => {
  it("returns a value while its TTL is valid", () => {
    writeCache("rooms:u1", [{ id: "r1" }], 60_000);
    expect(readCache("rooms:u1")).toEqual([{ id: "r1" }]);
  });

  it("treats a value past its TTL as expired", () => {
    writeCache("rooms:u1", [{ id: "r1" }], 1_000);
    vi.advanceTimersByTime(1_001);
    expect(readCache("rooms:u1")).toBeUndefined();
  });

  it("ignores corrupt entries", () => {
    store.setItem("bdap.cache.v2:rooms:u1", "{not json");
    expect(readCache("rooms:u1")).toBeUndefined();
  });

  it("clears only the keys under a prefix", () => {
    writeCache("data:a:1", "a1", 60_000);
    writeCache("data:a:2", "a2", 60_000);
    writeCache("data:b:1", "b1", 60_000);
    clearCache("data:a:");
    expect(readCache("data:a:1")).toBeUndefined();
    expect(readCache("data:a:2")).toBeUndefined();
    expect(readCache("data:b:1")).toBe("b1");
  });
});

describe("cacheFirst", () => {
  it("does not call the loader again while the copy is fresh", async () => {
    const load = vi.fn().mockResolvedValue({ name: "CSE B" });
    expect(await cacheFirst("room:r1", 60_000, load)).toEqual({ name: "CSE B" });
    expect(await cacheFirst("room:r1", 60_000, load)).toEqual({ name: "CSE B" });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("falls back to the last copy when the network fails", async () => {
    writeCache("room:r1", { name: "CSE B" }, 1_000);
    vi.advanceTimersByTime(5_000);
    const load = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await cacheFirst("room:r1", 1_000, load)).toEqual({ name: "CSE B" });
  });

  it("rethrows when there is nothing cached", async () => {
    await expect(cacheFirst("room:missing", 1_000, () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
  });

  it("asks the server after an explicit reload, then caches the new copy", async () => {
    const first = vi.fn().mockResolvedValue({ visits: 1 });
    expect(await cacheFirst("room:reload", 60_000, first)).toEqual({ visits: 1 });

    bumpReadGeneration();
    const second = vi.fn().mockResolvedValue({ visits: 2 });
    expect(await cacheFirst("room:reload", 60_000, second)).toEqual({ visits: 2 });
    expect(second).toHaveBeenCalledTimes(1);

    const third = vi.fn();
    expect(await cacheFirst("room:reload", 60_000, third)).toEqual({ visits: 2 });
    expect(third).not.toHaveBeenCalled();
  });

  it("keeps the old copy when the reload's fetch fails", async () => {
    const first = vi.fn().mockResolvedValue({ visits: 3 });
    await cacheFirst("room:reload-offline", 60_000, first);
    bumpReadGeneration();
    const offline = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await cacheFirst("room:reload-offline", 60_000, offline)).toEqual({ visits: 3 });
  });
});

describe("session cache", () => {
  it("distinguishes never-cached from signed-out and exposes the user id", () => {
    expect(readCachedSession()).toBeUndefined();
    writeCachedSession(null);
    expect(readCachedSession()).toBeNull();
    expect(cachedUserId()).toBe("");

    writeCachedSession({ userId: "u1", email: null, suggestedName: null, profile: null });
    expect(readCachedSession()?.userId).toBe("u1");
    expect(cachedUserId()).toBe("u1");
  });
});

describe("upsertCache", () => {
  it("creates a cache entry when missing and updates an existing one", () => {
    expect(readCache<string[]>("upi:r1")).toBeUndefined();
    upsertCache<string[]>("upi:r1", 60_000, (prev) => [...(prev ?? []), "offline-upi-1"]);
    expect(readCache<string[]>("upi:r1")).toEqual(["offline-upi-1"]);

    upsertCache<string[]>("upi:r1", 60_000, (prev) => [...(prev ?? []), "offline-upi-2"]);
    expect(readCache<string[]>("upi:r1")).toEqual(["offline-upi-1", "offline-upi-2"]);
  });
});
