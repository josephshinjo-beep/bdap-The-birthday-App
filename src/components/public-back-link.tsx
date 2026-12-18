"use client";
import { useSession } from "./providers";
import { BackLink } from "./ui";

/**
 * Back link for public pages (how-it-works, privacy, terms): signed-in users
 * go to their rooms; signed-out visitors go to the bdap home page instead of
 * bouncing off the login wall.
 */
export function PublicBackLink() {
  const { session, loading } = useSession();
  if (loading) return <span className="back invisible" aria-hidden="true">← bdap home</span>;
  return session ? (
    <BackLink href="/rooms">My rooms</BackLink>
  ) : (
    <BackLink href="https://bdap.surf">bdap home</BackLink>
  );
}
