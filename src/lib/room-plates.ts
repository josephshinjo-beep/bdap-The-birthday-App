export type RoomPlateThemeId =
  | "default"
  | "cake"
  | "ticket"
  | "balloons"
  | "stamp"
  | "gifts"
  | "star"
  | "crown"
  | "disco"
  | "icecream"
  | "camera"
  | "floral"
  | "fireworks";

export interface RoomPlateTemplate {
  id: Exclude<RoomPlateThemeId, "default">;
  label: string;
  image: string;
  /** True when the banner background is dark plum/navy and needs light text. */
  dark: boolean;
}

export const ROOM_PLATE_TEMPLATES: RoomPlateTemplate[] = [
  { id: "cake", label: "Cake Ribbon", image: "/room-plates/plate_01.png", dark: false },
  { id: "ticket", label: "Party Ticket", image: "/room-plates/plate_02.png", dark: false },
  { id: "balloons", label: "Plum Balloons", image: "/room-plates/plate_03.png", dark: true },
  { id: "stamp", label: "Postage Stamp", image: "/room-plates/plate_04.png", dark: false },
  { id: "gifts", label: "Gift Boxes", image: "/room-plates/plate_05.png", dark: false },
  { id: "star", label: "Shooting Star", image: "/room-plates/plate_06.png", dark: false },
  { id: "crown", label: "Royal Crown", image: "/room-plates/plate_07.png", dark: false },
  { id: "disco", label: "Disco Night", image: "/room-plates/plate_08.png", dark: true },
  { id: "icecream", label: "Ice Cream", image: "/room-plates/plate_09.png", dark: false },
  { id: "camera", label: "Polaroid", image: "/room-plates/plate_10.png", dark: false },
  { id: "floral", label: "Floral", image: "/room-plates/plate_11.png", dark: false },
  { id: "fireworks", label: "Fireworks", image: "/room-plates/plate_12.png", dark: true },
];

export const ROOM_PLATE_OPTIONS: { id: RoomPlateThemeId; label: string }[] = [
  { id: "default", label: "Default" },
  ...ROOM_PLATE_TEMPLATES.map((t) => ({ id: t.id, label: t.label })),
];

const TEMPLATE_MAP = new Map<string, RoomPlateTemplate>(ROOM_PLATE_TEMPLATES.map((t) => [t.id, t]));

export function isValidPlateTheme(value: unknown): value is RoomPlateThemeId {
  return value === "default" || (typeof value === "string" && TEMPLATE_MAP.has(value));
}

export function getPlateTemplate(id: RoomPlateThemeId | undefined | null): RoomPlateTemplate | null {
  if (!id || id === "default") return null;
  return TEMPLATE_MAP.get(id) ?? null;
}
