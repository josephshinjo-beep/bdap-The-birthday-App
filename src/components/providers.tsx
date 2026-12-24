"use client";
import { createContext, Suspense, useCallback, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { readCachedSession, clearCache, bumpReadGeneration, notifyCacheSubscribers } from "@/lib/cache";
import { data, dataMode } from "@/lib/data";
import { flushOutbox, initOutbox, reloadOutboxFromDb } from "@/lib/offline-outbox";
import { onMockChange } from "@/lib/data/mock";
import { claimDeviceFor } from "@/lib/push-device";
import { publishSession, sessionStore } from "@/lib/session-store";
import { getBrowserSupabase } from "@/lib/supabase/client";
import type { Session } from "@/lib/types";
import { CardFx } from "./card-fx";
import { DemoSwitcher } from "./demo-switcher";
import { InstallBanner, isStandalone } from "./install-prompt";
import { NetworkStatus } from "./network-status";

interface SessionState {
  session: Session | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionState>({ session: null, loading: true, refresh: async () => {} });

export function useSession() {
  return useContext(SessionContext);
}

export function Providers({ children }: { children: ReactNode }) {
  const { session, loading } = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );
  // Guards against two refreshes (mount + auth event) resolving out of order.
  const request = useRef(0);
  const currentUser = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    let next: Session | null = null;
    try {
      next = await data.getSession();
    } catch {
      // Slow or offline: keep the copy we already showed. Only give up when we
      // never had one, so a signed-out visitor isn't left on a spinner.
      if (id !== request.current) return;
      const cached = readCachedSession();
      publishSession(cached ?? null);
      return;
    }
    if (id !== request.current) return;

    // A different account (or a sign-out) must never read the previous
    // account's cached rooms.
    const nextUser = next?.userId ?? null;
    if (nextUser !== currentUser.current) clearCache();
    currentUser.current = nextUser;
    publishSession(next);
  }, []);

  useEffect(() => {
    // The session store already shows the cached profile on this first client
    // pass; this network read only corrects it.
    currentUser.current = sessionStore.getSnapshot().session?.userId ?? null;
    void refresh();
    if (dataMode === "mock") return onMockChange(() => void refresh());
    const { data: sub } = getBrowserSupabase().auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION") return;
      if (event === "SIGNED_OUT") {
        clearCache();
        currentUser.current = null;
      }
      void refresh();
    });
    return () => sub.subscription.unsubscribe();
  }, [refresh]);

  // Push goes to whoever is signed in on this browser, never a previous account.
  const userId = session?.userId;
  useEffect(() => {
    if (userId && dataMode !== "mock") void claimDeviceFor(userId);
  }, [userId]);

  // Admin monitoring: last-active heartbeat + PWA install detection.
  // Standalone display-mode (or appinstalled) means the installed app was opened.
  useEffect(() => {
    if (!userId || dataMode === "mock") return;
    const record = (standalone: boolean, force = false) => {
      const key = `bdap-activity-${userId}`;
      const last = Number(localStorage.getItem(key) ?? 0);
      if (!force && Date.now() - last < 30 * 60 * 1000) return;
      localStorage.setItem(key, String(Date.now()));
      void getBrowserSupabase()
        .rpc("record_client_activity", { p_standalone: standalone })
        .then(() => {}, () => {});
    };
    record(isStandalone());
    const onInstalled = () => record(true, true);
    const onVisible = () => {
      if (document.visibilityState === "visible") record(isStandalone());
    };
    window.addEventListener("appinstalled", onInstalled);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("appinstalled", onInstalled);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId]);

  useEffect(() => {
    void initOutbox().then(() => flushOutbox());
    if (!("serviceWorker" in navigator)) return;
    let reg: ServiceWorkerRegistration | undefined;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((r) => {
        reg = r;
      })
      .catch(() => {});
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "BDAP_SYNC_COMPLETE") {
        clearCache("data:");
        bumpReadGeneration();
        void reloadOutboxFromDb().then(() => notifyCacheSubscribers());
      }
    };
    const onOnline = () => void flushOutbox();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void reg?.update().catch(() => {});
        void flushOutbox();
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      navigator.serviceWorker.removeEventListener("message", onMessage);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <SessionContext.Provider value={{ session, loading, refresh }}>
      <CardFx />
      <NetworkStatus />
      {children}
      <Suspense fallback={null}>
        <InstallBanner />
      </Suspense>
      {dataMode === "mock" && <DemoSwitcher />}
    </SessionContext.Provider>
  );
}
