/** Room names stay short so cards and headers never collapse. */
export const ROOM_NAME_MIN = 2;
export const ROOM_NAME_MAX = 40;

export function roomNameError(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < ROOM_NAME_MIN) return `Room name needs at least ${ROOM_NAME_MIN} characters.`;
  if (trimmed.length > ROOM_NAME_MAX) return `Room name is too long. Keep it to ${ROOM_NAME_MAX} characters or less.`;
  return null;
}

export function isValidRoomName(name: string): boolean {
  return roomNameError(name) === null;
}
