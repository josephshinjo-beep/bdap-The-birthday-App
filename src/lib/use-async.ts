"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { bumpReadGeneration, subscribeCache } from "./cache";

export interface AsyncState<T> {
  data: T | undefined;
  error: Error | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Runs an async loader when deps change; `reload()` runs it again.
 * Also refreshes quietly when background SWR or offline sync updates the cache.
 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<{ data: T | undefined; error: Error | null; loading: boolean }>({ data: undefined, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const [cacheTick, setCacheTick] = useState(0);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  useEffect(() => {
    return subscribeCache(() => setCacheTick((t) => t + 1));
  }, []);

  useEffect(() => {
    let live = true;
    fnRef.current().then(
      (data) => live && setState({ data, error: null, loading: false }),
      (error: Error) => live && setState((s) => ({ data: s.data, error, loading: false })),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, cacheTick]);

  const reload = useCallback(() => {
    // `reload()` means "ask the server", so the next read skips the cached copy.
    bumpReadGeneration();
    setTick((t) => t + 1);
  }, []);
  return { ...state, reload };
}
