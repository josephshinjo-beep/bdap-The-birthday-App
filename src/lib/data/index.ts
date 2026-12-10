"use client";
// Picks the data layer: "mock" when Supabase env vars are missing, else "supabase".
// Set NEXT_PUBLIC_DATA_MODE=mock to force the mock even with Supabase configured.
import { hasSupabase } from "@/lib/supabase/env";
import { trackDataApi } from "@/lib/network-status";
import type { DataApi } from "./api";
import { withCache } from "./cached";
import { mockApi } from "./mock";
import { supabaseApi } from "./supabase";

export const dataMode = process.env.NEXT_PUBLIC_DATA_MODE === "mock" || !hasSupabase ? "mock" : "supabase";

// The mock layer already lives in localStorage; only the network backend needs the cache.
const base: DataApi = dataMode === "mock" ? mockApi : withCache(supabaseApi);

// Count in-flight calls for the small "Loading…" pill on slow connections.
export const data: DataApi = trackDataApi(base);

export type { DataApi } from "./api";
