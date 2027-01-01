import type { PlanCommand } from "../commands";
import { compassSide, rearSideOf } from "../exterior/facing";
import { deriveLevelGeometry, openingHostIntervals, roomFaceIndices } from "../geometry/derive";
import { findFaceIndexContaining } from "../geometry/faces";
import { roundToPrecision } from "../geometry/numeric";
import { pointAtParam } from "../geometry/walls";
import { DOOR_PRESET } from "../plan/defaults";
import type { Id, Level, Opening, RoomType } from "../plan/types";
import { wallsFacing } from "./exteriorTools";

/**
 * A front door for a house whose layout put its way in at the side, as the
 * shallow, wide ones do (the hall runs end to end, so its door is on the
 * end). It opens into the hall or a living space, as near the middle of the
 * front as the room allows, clear of its furniture. A window in the way
 * moves along into the wall that's left.
 */

/** Rooms a front door can open into, best first. Never a bedroom or a bathroom. */
const WELCOMING: RoomType[] = ["hall", "living", "kitchen_dining", "dining"];
/** Kept clear inside the door so it opens, m, and beside it. */
const SWING = 0.95;
const BESIDE = 0.2;
/** The narrowest a window is squeezed to make way for the door, m. */
const MIN_WINDOW = 0.9;

/** Whether this is a way in on the street side. */
export function isFrontDoor(level: Level, door: Opening): boolean {
  return door.kind === "door" && !door.garage && wallsFacing(level, compassSide("front", rearSideOf(level))).includes(door.wallId);
}

/** Whether the street side has a door. */
export function hasFrontDoor(level: Level): boolean {
  const walls = wallsFacing(level, compassSide("front", rearSideOf(level)));
  return Object.values(level.openings).some((o) => o.kind === "door" && !o.garage && walls.includes(o.wallId));
}

/** The commands that add the door: none when the front has one already or no room can take it. */
export function frontDoorCommands(level: Level, id: Id): PlanCommand[] {
  const walls = wallsFacing(level, compassSide("front", rearSideOf(level)));
  const openings = Object.values(level.openings);
  if (hasFrontDoor(level)) return [];
  const geometry = deriveLevelGeometry(level);
  const roomOfFace = new Map([...roomFaceIndices(level)].map(([roomId, face]) => [face, level.rooms[roomId]]));
  const width = DOOR_PRESET.width;
  let best: { rank: number; off: number; commands: PlanCommand[] } | null = null;
  for (const wallId of walls) {
    const axis = geometry.axes.get(wallId)!;
    const roomAt = (s: number, side: 1 | -1) => {
      const p = pointAtParam(axis, s);
      const reach = side * (axis.wall.thickness / 2 + 0.3);
      return roomOfFace.get(findFaceIndexContaining(geometry.faces, { x: p.x + axis.normal.x * reach, y: p.y + axis.normal.y * reach }));
    };
    for (const [lo, hi] of openingHostIntervals(geometry, wallId)) {
      const middle = (lo + hi) / 2;
      const inward = roomAt(middle, 1) ? 1 : -1;
      const room = roomAt(middle, inward);
      const rank = room ? WELCOMING.indexOf(room.type) : -1;
      if (rank < 0) continue;
      const windows = openings.filter((o) => o.wallId === wallId && o.offset >= lo - 1e-6 && o.offset + o.width <= hi + 1e-6);
      // Where furniture stands along this wall.
      const taken: Array<[number, number]> = [];
      for (const f of Object.values(level.furniture)) {
        const turned = f.rotation % 180 !== 0;
        const half = { x: (turned ? f.depth : f.width) / 2, y: (turned ? f.width : f.depth) / 2 };
        const rel = { x: f.position.x - axis.start.x, y: f.position.y - axis.start.y };
        const dir = { x: Math.abs(axis.normal.y), y: Math.abs(axis.normal.x) };
        const away = (rel.x * axis.normal.x + rel.y * axis.normal.y) * inward - (half.x * dir.y + half.y * dir.x);
        const along = Math.abs(rel.x * dir.x + rel.y * dir.y);
        const reach = half.x * dir.x + half.y * dir.y;
        if (away < axis.wall.thickness / 2 + SWING && away > -SWING) taken.push([along - reach, along + reach]);
      }
      for (let offset = lo + BESIDE; offset + width <= hi - BESIDE + 1e-9; offset += 0.1) {
        if (taken.some(([a, b]) => offset < b + BESIDE && offset + width > a - BESIDE)) continue;
        const off = Math.abs(offset + width / 2 - axis.length / 2);
        if (best && (best.rank < rank || (best.rank === rank && best.off <= off))) continue;
        const moved = clearOf(windows, [offset - BESIDE, offset + width + BESIDE], [lo + BESIDE, hi - BESIDE]);
        if (!moved) continue;
        best = { rank, off, commands: [...moved, { type: "addOpening", levelId: level.id, opening: { id, kind: "door", wallId, offset: roundToPrecision(offset), width, height: DOOR_PRESET.height, hinge: "start", swingSide: inward === 1 ? "left" : "right" } }] };
      }
    }
  }
  return best?.commands ?? [];
}

/** Moves the room's windows out of the door's stretch, narrower if need be; null when one would have nowhere to go. */
function clearOf(windows: Opening[], door: [number, number], span: [number, number]): PlanCommand[] | null {
  const hit = windows.filter((w) => w.offset < door[1] && w.offset + w.width > door[0]);
  if (!hit.length) return [];
  if (windows.length > 1) return null;
  const [w] = hit;
  const [lo, hi] = door[0] - span[0] > span[1] - door[1] ? [span[0], door[0]] : [door[1], span[1]];
  const width = Math.min(w.width, hi - lo);
  if (width < MIN_WINDOW) return null;
  return [{ type: "updateOpening", openingId: w.id, changes: { offset: roundToPrecision((lo + hi - width) / 2), width: roundToPrecision(width) } }];
}
