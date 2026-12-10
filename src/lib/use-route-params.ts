"use client";
import { useParams } from "next/navigation";
import { useSyncExternalStore } from "react";

interface RoomParams {
  id: string;
  celebrationId: string;
}

function parsePathname(pathname: string): RoomParams {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "rooms") return { id: "", celebrationId: "" };
  const id = parts[1] ?? "";
  let celebrationId = "";
  if ((parts[2] === "surprise" || parts[2] === "wall") && parts[3]) {
    celebrationId = parts[3];
  } else if (parts[2] === "manage" && parts[3] === "celebrations" && parts[4]) {
    celebrationId = parts[4];
  }
  return { id, celebrationId };
}

const subscribe = (cb: () => void) => {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("popstate", cb);
  return () => window.removeEventListener("popstate", cb);
};

let lastPath = "";
let lastParsed: RoomParams = { id: "", celebrationId: "" };

function getClientSnapshot(): RoomParams {
  const p = typeof window !== "undefined" ? window.location.pathname : "";
  if (p !== lastPath) {
    lastPath = p;
    lastParsed = parsePathname(p);
  }
  return lastParsed;
}

const SERVER_FALLBACK: RoomParams = { id: "", celebrationId: "" };

/**
 * Resolves room `id` and `celebrationId` from the real browser URL on the client
 * so cached template HTML shells can be reused across any room without reading a
 * stale `__next_f` route parameter.
 */
export function useRoomRouteParams(): RoomParams {
  const nextParams = useParams<{ id?: string; celebrationId?: string }>();
  const client = useSyncExternalStore(subscribe, getClientSnapshot, () => SERVER_FALLBACK);
  return {
    id: client.id || nextParams.id || "",
    celebrationId: client.celebrationId || nextParams.celebrationId || "",
  };
}
