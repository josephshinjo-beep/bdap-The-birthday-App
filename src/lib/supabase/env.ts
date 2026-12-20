// Public Supabase settings. When either is missing (or NEXT_PUBLIC_DATA_MODE=mock) the app runs on mock data.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
export const hasSupabase = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const isMockMode = process.env.NEXT_PUBLIC_DATA_MODE === "mock" || !hasSupabase;
export const serverDataMode: "mock" | "supabase" = isMockMode ? "mock" : "supabase";
