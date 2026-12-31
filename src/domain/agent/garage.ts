import type { PlanCommand } from "../commands";
import { GARAGE_DOOR } from "../exterior/catalog";
import { extensionById, extensionSetback, extensionWallIds } from "../exterior/extensions";
import { compassSide, rearSideOf } from "../exterior/facing";
import { deriveLevelGeometry } from "../geometry/derive";
import { analyzeEnvelope, type EnvelopeSide } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import type { Id, Level, PlanDocument, RoomType, SectionRoof } from "../plan/types";
import { runAll, wallsFacing } from "./exteriorTools";
import { roomsBeside, windowRooms } from "./windowRooms";

/**
 * A garage built onto a side of the house: an extension whose street side is
 * a garage door. It stands as near the front as it can without taking a
 * living room's or bedroom's only window.
 */

/** Rooms that need daylight, so a garage never covers their last window. */
const DAYLIT: RoomType[] = ["living", "kitchen", "kitchen_dining", "dining", "bedroom", "primary_bedroom", "office", "unspecified"];
/** Rooms a door from the garage may open into. */
const THROUGH: RoomType[] = ["hall", "utility", "kitchen", "kitchen_dining", "storage"];
const LENGTH = { usual: 6, least: 5 };
const HEIGHT = 2.6;
const OUT: Record<EnvelopeSide, { x: number; y: number }> = { south: { x: 0, y: -1 }, north: { x: 0, y: 1 }, east: { x: 1, y: 0 }, west: { x: -1, y: 0 } };

export type GarageOutcome = { ok: true; document: PlanDocument; roomId: Id } | { ok: false; message: string };

/** The house's garages: rooms with a garage door of their own. */
export const hasGarageDoor = (level: Level): boolean => Object.values(level.openings).some((o) => o.kind === "door" && o.garage);

/** Rooms that need daylight and have no window. */
export const darkRooms = (level: Level): Set<Id> => {
  const lit = new Set(windowRooms(level).values());
  return new Set(Object.values(level.rooms).filter((r) => DAYLIT.includes(r.type) && !lit.has(r.id)).map((r) => r.id));
};

export function addGarageOn(document: PlanDocument, idPrefix: string, side: "left" | "right", cars: 1 | 2, roofForm: "flat" | "hipped" | "gabled" | undefined): GarageOutcome {
  const ground = document.levels[0];
  const rear = rearSideOf(ground);
  const front = compassSide("front", rear);
  const facing = compassSide(side, rear);
  const own = extensionWallIds(ground);
  const axes = deriveLevelGeometry(ground).axes;
  const roof: SectionRoof = { form: roofForm === "hipped" || roofForm === "gabled" ? roofForm : "flat" };
  const doorWidth = cars === 2 ? GARAGE_DOOR.double : GARAGE_DOOR.single;
  const before = darkRooms(ground);
  const toStreet = (p: { x: number; y: number }) => p.x * OUT[front].x + p.y * OUT[front].y;
  let why = `there's no wall on the ${side} long enough for a garage`;
  const walls = wallsFacing(ground, facing).filter((id) => !own.has(id));
  walls.sort((a, b) => Math.max(toStreet(axes.get(b)!.start), toStreet(axes.get(b)!.end)) - Math.max(toStreet(axes.get(a)!.start), toStreet(axes.get(a)!.end)));
  for (const wallId of walls) {
    const axis = axes.get(wallId)!;
    const gap = extensionSetback(axis.wall.thickness) - axis.wall.thickness / 2;
    const length = Math.min(LENGTH.usual, Math.floor((axis.length - 2 * gap) * 10) / 10);
    if (length < LENGTH.least) continue;
    const streetAtStart = toStreet(axis.start) > toStreet(axis.end);
    const room = axis.length - 2 * gap - length;
    for (let back = 0; back <= room + 1e-6; back += 0.5) {
      const offset = roundToPrecision(streetAtStart ? gap + back : axis.length - gap - length - back);
      const id = `${idPrefix}garage`;
      const put = runAll(document, [{ type: "addExtension", extension: { id, wallId, width: length, depth: roundToPrecision(doorWidth + 1), offset, height: Math.min(HEIGHT, ground.defaultWallHeight), roof } }], `${idPrefix}a-`);
      if (!put.ok) {
        why = put.message;
        continue;
      }
      const made = put.document.levels[0];
      const parts = extensionById(made, id)!;
      if ([...darkRooms(made)].some((r) => r !== parts.extension.roomId && !before.has(r))) {
        why = "it would cover a room's only window";
        continue;
      }
      if (wayBlocked(made, id, front)) {
        why = `the rest of the house would stand in front of its door on the ${side}`;
        continue;
      }
      const finished = fitOut(put.document, id, front, doorWidth, `${idPrefix}b-`);
      if (finished) return { ok: true, document: finished, roomId: parts.extension.roomId };
      why = "its door doesn't fit";
    }
  }
  return { ok: false, message: why };
}

/** Whether part of the house stands between a garage's street side and the street, so no car could reach its door. */
function wayBlocked(level: Level, id: Id, front: EnvelopeSide): boolean {
  const parts = extensionById(level, id)!;
  const axes = deriveLevelGeometry(level).axes;
  const out = OUT[front];
  /** How far a wall reaches towards the street, and what it spans across it. */
  const span = (wallId: Id) => {
    const { start, end } = axes.get(wallId)!;
    const across = [start, end].map((p) => p.x * out.y + p.y * out.x);
    const reach = [start, end].map((p) => p.x * out.x + p.y * out.y);
    return { lo: Math.min(...across), hi: Math.max(...across), near: Math.min(...reach), far: Math.max(...reach) };
  };
  const street = [parts.sideAId, parts.sideBId].map(span).reduce((a, b) => (b.far > a.far ? b : a));
  const edge = 0.3;
  return level.envelope.wallIds.some((wallId) => {
    const wall = span(wallId);
    return wall.near > street.far + edge && wall.lo < street.hi - edge && wall.hi > street.lo + edge;
  });
}

/** The new room made a garage: its garden-room glazing out, a garage door in on the street side. */
function fitOut(document: PlanDocument, id: Id, front: EnvelopeSide, width: number, idPrefix: string): PlanDocument | null {
  const level = document.levels[0];
  const parts = extensionById(level, id)!;
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const around = new Set([parts.sideAId, parts.frontWallId, parts.sideBId]);
  const street = [parts.sideAId, parts.sideBId].find((w) => env.info.sideOfWall[w] === front);
  if (!street) return null;
  const length = deriveLevelGeometry(level).axes.get(street)!.length;
  const height = Math.min(GARAGE_DOOR.height, level.walls[street].height - 0.2);
  const names = new Set(document.levels.flatMap((l) => Object.values(l.rooms).map((r) => r.name)));
  let name = "Garage";
  for (let n = 2; names.has(name); n++) name = `Garage ${n}`;
  const commands: PlanCommand[] = [
    ...Object.values(level.openings).filter((o) => around.has(o.wallId) || (o.wallId === parts.innerWallId && !throughTo(level, o.id, parts.extension.roomId))).map((o): PlanCommand => ({ type: "deleteOpening", openingId: o.id })),
    { type: "addOpening", levelId: level.id, opening: { id: `${idPrefix}door`, kind: "door", wallId: street, offset: roundToPrecision((length - width) / 2), width, height: roundToPrecision(height), hinge: "start", swingSide: "left", garage: true } },
    { type: "updateRoom", roomId: parts.extension.roomId, changes: { name, type: "garage", floorMaterial: "concrete" } },
  ];
  const made = runAll(document, commands, idPrefix);
  return made.ok ? made.document : null;
}

/** Whether a door between the garage and the house opens into a room that can take one: never a bedroom. */
function throughTo(level: Level, doorId: Id, garageId: Id): boolean {
  const door = level.openings[doorId];
  const rooms = roomsBeside(level, door.wallId, door.offset + door.width / 2);
  return rooms.filter((r) => r !== garageId).every((r) => THROUGH.includes(level.rooms[r].type));
}
