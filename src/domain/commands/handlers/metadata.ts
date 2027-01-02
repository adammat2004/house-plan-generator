import { LIMITS } from "../../plan/defaults";
import { CIRCULATION_KINDS, EXTERNAL_WALL_PREFERENCES, FLOOR_MATERIALS, FLOOR_TONES, INTERIOR_STYLES, ROOM_TYPES, PAINT_COLOURS, roomFittingsSchema } from "../../plan/schema";
import type { Id, Level, Room, RoomFittings } from "../../plan/types";
import { fail } from "../ops";
import type { RoomChanges, RoomFittingChanges } from "../types";

const MAX_AREA = 10_000;
type OptionalKey = "targetArea" | "minArea" | "maxArea" | "floorMaterial" | "floorTone" | "wallColour" | "interiorStyle" | "fittings" | "externalWall" | "locked" | "circulation";

/** A room's fitted parts with some changed, always in the same order; null when nothing is left of its own. */
function mergedFittings(roomId: Id, now: RoomFittings | undefined, changes: RoomFittingChanges): RoomFittings | null {
  const all: Record<string, unknown> = { ...now, ...changes };
  const own = Object.fromEntries(Object.keys(roomFittingsSchema.shape).flatMap((key) => (all[key] == null ? [] : [[key, all[key]]])));
  const read = roomFittingsSchema.safeParse(own);
  if (!read.success || Object.keys(changes).some((key) => !(key in roomFittingsSchema.shape))) fail("invalid-value", "Unknown fitting.", [roomId]);
  return Object.keys(own).length ? read.data : null;
}

export function updateRoom(level: Level, roomId: Id, changes: RoomChanges): Level {
  const room = level.rooms[roomId];
  if (!room) fail("not-found", "That room no longer exists.", [roomId]);
  if (!changes || typeof changes !== "object") fail("invalid-value", "Nothing to change.", [roomId]);
  const next: Room = { ...room };
  if (changes.name !== undefined) {
    const trimmed = typeof changes.name === "string" ? changes.name.trim() : "";
    if (trimmed.length === 0) fail("invalid-value", "Room name can't be empty.", [roomId]);
    if (trimmed.length > LIMITS.maxNameLength) {
      fail("invalid-value", `Room name must be at most ${LIMITS.maxNameLength} characters.`, [roomId]);
    }
    next.name = trimmed;
  }
  if (changes.type !== undefined) {
    if (!(ROOM_TYPES as readonly string[]).includes(changes.type)) fail("invalid-value", "Unknown room type.", [roomId]);
    next.type = changes.type;
  }
  const setOptional = <K extends OptionalKey>(key: K, value: Room[K] | null | undefined) => {
    if (value === undefined) return;
    if (value === null) delete next[key];
    else next[key] = value;
  };
  for (const key of ["targetArea", "minArea", "maxArea"] as const) {
    const value = changes[key];
    if (value !== undefined && value !== null && (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > MAX_AREA)) {
      fail("invalid-value", `Areas must be between 0 and ${MAX_AREA} m².`, [roomId]);
    }
    setOptional(key, value === null || value === undefined ? value : Math.round(value * 100) / 100);
  }
  if (changes.floorMaterial != null && !(FLOOR_MATERIALS as readonly string[]).includes(changes.floorMaterial)) {
    fail("invalid-value", "Unknown floor material.", [roomId]);
  }
  setOptional("floorMaterial", changes.floorMaterial);
  if (changes.floorTone != null && !(FLOOR_TONES as readonly string[]).includes(changes.floorTone)) fail("invalid-value", "Unknown floor shade.", [roomId]);
  setOptional("floorTone", changes.floorTone);
  if (changes.wallColour != null && !(PAINT_COLOURS as readonly string[]).includes(changes.wallColour)) fail("invalid-value", "Unknown wall colour.", [roomId]);
  setOptional("wallColour", changes.wallColour);
  if (changes.interiorStyle != null && !(INTERIOR_STYLES as readonly string[]).includes(changes.interiorStyle)) fail("invalid-value", "Unknown interior style.", [roomId]);
  setOptional("interiorStyle", changes.interiorStyle);
  if (changes.fittings !== undefined) setOptional("fittings", changes.fittings && mergedFittings(roomId, room.fittings, changes.fittings));
  if (changes.externalWall != null && !(EXTERNAL_WALL_PREFERENCES as readonly string[]).includes(changes.externalWall)) {
    fail("invalid-value", "Unknown external wall preference.", [roomId]);
  }
  setOptional("externalWall", changes.externalWall);
  if (changes.locked != null && typeof changes.locked !== "boolean") fail("invalid-value", "Pinned must be true or false.", [roomId]);
  // Unpinned rooms carry no flag, so files stay as they were.
  setOptional("locked", changes.locked === false ? null : changes.locked);
  if (changes.circulation != null && !(CIRCULATION_KINDS as readonly string[]).includes(changes.circulation)) fail("invalid-value", "Unknown kind of hall.", [roomId]);
  setOptional("circulation", changes.circulation);
  if (next.minArea !== undefined && next.maxArea !== undefined && next.minArea > next.maxArea) {
    fail("invalid-value", "Minimum area can't be larger than maximum area.", [roomId]);
  }
  if (JSON.stringify(next) === JSON.stringify(room)) return level;
  return { ...level, rooms: { ...level.rooms, [roomId]: next } };
}

export function setRearWall(level: Level, wallId: Id | null): Level {
  if (wallId !== null) {
    if (!level.walls[wallId]) fail("not-found", "That wall no longer exists.", [wallId]);
    if (!level.envelope.wallIds.includes(wallId)) {
      fail("rear-wall-invalid", "Only an external wall can be marked as the rear wall.", [wallId]);
    }
  }
  if (level.rearWallId === wallId) return level;
  return { ...level, rearWallId: wallId };
}
