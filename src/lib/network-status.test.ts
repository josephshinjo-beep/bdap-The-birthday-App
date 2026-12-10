import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = () => void;

let online: boolean;
let handlers: Record<string, Handler[]>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  online = true;
  handlers = {};
  vi.stubGlobal("navigator", {
    get onLine() {
      return online;
    },
  });
  vi.stubGlobal("window", {
    addEventListener: (event: string, handler: Handler) => {
      (handlers[event] ??= []).push(handler);
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup() {
  const store = await import("./network-status");
  store.startNetworkTracking();
  return store;
}

function fire(event: "online" | "offline") {
  for (const handler of handlers[event] ?? []) handler();
}

describe("trackRequest", () => {
  it("shows the loading state only after a request stays slow for the delay", async () => {
    const { trackRequest, networkStore } = await setup();
    let finish!: () => void;
    const request = new Promise<void>((resolve) => (finish = resolve));

    trackRequest(request);
    expect(networkStore.getSnapshot().slow).toBe(false);

    await vi.advanceTimersByTimeAsync(699);
    expect(networkStore.getSnapshot().slow).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(networkStore.getSnapshot().slow).toBe(true);

    finish();
    await request;
    await Promise.resolve();
    expect(networkStore.getSnapshot().slow).toBe(false);
    expect(networkStore.getSnapshot().pending).toBe(0);
  });

  it("never flashes the loading state for a quick request", async () => {
    const { trackRequest, networkStore } = await setup();
    const request = Promise.resolve();
    trackRequest(request);
    await request;
    await Promise.resolve();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(networkStore.getSnapshot().slow).toBe(false);
  });

  it("does not start the slow clock twice for overlapping calls", async () => {
    const { trackRequest, networkStore } = await setup();
    const first = new Promise<void>(() => {});
    trackRequest(first);
    await vi.advanceTimersByTimeAsync(400);
    trackRequest(new Promise<void>(() => {}));
    // The second call must not push the deadline out to 1.1s.
    await vi.advanceTimersByTimeAsync(300);
    expect(networkStore.getSnapshot().slow).toBe(true);
  });
});

describe("connection changes", () => {
  it("reports no internet, then a short 'back online' state", async () => {
    const { networkStore } = await setup();
    expect(networkStore.getSnapshot().online).toBe(true);

    online = false;
    fire("offline");
    expect(networkStore.getSnapshot().online).toBe(false);

    online = true;
    fire("online");
    expect(networkStore.getSnapshot()).toMatchObject({ online: true, recovered: true });

    await vi.advanceTimersByTimeAsync(2_600);
    expect(networkStore.getSnapshot().recovered).toBe(false);
  });

  it("hides a slow request when the connection drops", async () => {
    const { trackRequest, networkStore } = await setup();
    trackRequest(new Promise<void>(() => {}));
    await vi.advanceTimersByTimeAsync(700);
    expect(networkStore.getSnapshot().slow).toBe(true);

    online = false;
    fire("offline");
    expect(networkStore.getSnapshot()).toMatchObject({ online: false, slow: false });
  });
});
