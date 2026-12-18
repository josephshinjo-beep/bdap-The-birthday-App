// Shared helpers for building room invite links and share text.

export function buildRoomInviteUrl(code: string, origin?: string): string {
  const path = `/join?code=${encodeURIComponent(code)}`;
  if (origin) return `${origin}${path}`;
  if (typeof window !== "undefined") return `${window.location.origin}${path}`;
  return path;
}

export function buildRoomShareText(roomName: string, code: string, url: string): string {
  return `Join ${roomName} on bdap with code ${code}: ${url}`;
}
