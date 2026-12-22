import { redirect } from "next/navigation";
import { connection } from "next/server";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ install?: string }>;
}) {
  // Per-request (cacheComponents): ?install=1 must not be baked at prerender.
  await connection();
  const { install } = await searchParams;
  // Landing "Download now" arrives as /?install=1 — keep the intent through
  // the redirect so the install takeover can show on /rooms (or over /login).
  redirect(install === "1" ? "/rooms?install=1" : "/rooms");
}
