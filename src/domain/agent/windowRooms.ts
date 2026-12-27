import { roomAtPoint } from "../design/analysis";
import { deriveLevelGeometry, roomFaceIndices } from "../geometry/derive";
import { findFaceIndexContaining } from "../geometry/faces";
import { pointAtParam } from "../geometry/walls";
import type { Id, Level, RoomType } from "../plan/types";

/** Rooms whose windows stay small and high. */
export const PRIVATE_ROOMS: ReadonlySet<RoomType> = new Set(["bathroom", "ensuite", "wc"]);
/** The most a private room's window is made without its room being asked for, and how it's usually set, m. */
export const PRIVATE_WINDOW = { max: 0.9, width: 0.7, height: 0.8, sillHeight: 1.3 } as const;

/** The room each window lights; one between two rooms (or none) is left out. */
export function windowRooms(level: Level): Map<Id, Id> {
  const geometry = deriveLevelGeometry(level);
  const roomOfFace = new Map([...roomFaceIndices(level)].map(([roomId, face]) => [face, roomId]));
  const out = new Map<Id, Id>();
  for (const w of Object.values(level.openings)) {
    const axis = w.kind === "window" ? geometry.axes.get(w.wallId) : undefined;
    if (!axis) continue;
    const p = pointAtParam(axis, w.offset + w.width / 2);
    for (const side of [1, -1]) {
      const reach = side * (axis.wall.thickness / 2 + 0.3);
      const room = roomOfFace.get(findFaceIndexContaining(geometry.faces, { x: p.x + axis.normal.x * reach, y: p.y + axis.normal.y * reach }));
      if (room) out.set(w.id, room);
    }
  }
  return out;
}

/** The rooms either side of a wall, at a point along it. */
export function roomsBeside(level: Level, wallId: Id, along: number): Id[] {
  const axis = deriveLevelGeometry(level).axes.get(wallId);
  if (!axis) return [];
  const p = pointAtParam(axis, along);
  return [1, -1].flatMap((side) => {
    const reach = side * (axis.wall.thickness / 2 + 0.2);
    return roomAtPoint(level, { x: p.x + axis.normal.x * reach, y: p.y + axis.normal.y * reach }) ?? [];
  });
}
