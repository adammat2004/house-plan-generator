import type { Id, Level, RoomType } from "./types";

/** Display names for room types; also the default name of a typed room. */
export const ROOM_TYPE_LABEL: Record<RoomType, string> = {
  unspecified: "Unassigned",
  living: "Living Room",
  kitchen: "Kitchen",
  kitchen_dining: "Kitchen / Dining",
  dining: "Dining Room",
  bedroom: "Bedroom",
  primary_bedroom: "Primary Bedroom",
  bathroom: "Bathroom",
  ensuite: "Ensuite",
  wc: "WC",
  utility: "Utility",
  hall: "Hall",
  office: "Office",
  storage: "Storage",
  garage: "Garage",
  pool: "Pool",
  gym: "Gym",
  cinema: "Cinema",
  games: "Games Room",
  library: "Library",
  wine_cellar: "Wine Cellar",
  spa: "Spa",
  dressing: "Dressing Room",
  playroom: "Playroom",
  pantry: "Pantry",
  other: "Other",
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** Other names the planners give rooms of a type. */
const ALSO_CALLED: Partial<Record<RoomType, string[]>> = {
  living: ["Family room", "Snug", "Lounge", "Open-plan living"],
  bedroom: ["Guest bedroom"],
  primary_bedroom: ["Master bedroom"],
  utility: ["Utility room"],
  hall: ["Landing", "Entrance hall"],
  office: ["Study", "Home office"],
  storage: ["Store", "Wardrobe", "Pantry"],
  pool: ["Swimming pool", "Indoor pool", "Pool room"],
  gym: ["Home gym", "Fitness room"],
  cinema: ["Home cinema", "Cinema room", "Media room"],
  wine_cellar: ["Wine room"],
  spa: ["Sauna", "Steam room"],
  playroom: ["Play room"],
  pantry: ["Larder"],
};

/** True when a name was generated (e.g. "Room 3", "Bedroom 2") rather than chosen by the user. */
export function isGeneratedRoomName(name: string, type: RoomType): boolean {
  if (/^Room \d+$/.test(name)) return true;
  return type !== "unspecified" && [ROOM_TYPE_LABEL[type], ...(ALSO_CALLED[type] ?? [])].some((usual) => new RegExp(`^${escape(usual)}( \\d+)?$`, "i").test(name));
}

/** A name for a room of `type` that no other room on the level uses: "Bedroom", then "Bedroom 2"… */
export function suggestRoomName(level: Level, roomId: Id | null, type: RoomType): string {
  const base = type === "unspecified" ? "Room" : ROOM_TYPE_LABEL[type];
  const taken = new Set(Object.values(level.rooms).filter((r) => r.id !== roomId).map((r) => r.name));
  if (type !== "unspecified" && !taken.has(base)) return base;
  for (let n = type === "unspecified" ? 1 : 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}
