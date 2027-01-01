import { layoutFaults } from "../agent/knockOns";
import { applyCommand } from "../commands/apply";
import { roomBehind } from "../commands/handlers/extensions";
import type { ExtensionChanges, PlanCommand, PlanIssue } from "../commands/types";
import { validateDocument } from "../commands/validate";
import { extensionStoreys, type ExtensionParts } from "../exterior/extensions";
import { furnishRoom } from "../furniture/furnish";
import { furnitureInRoom } from "../furniture/layout";
import { furnitureChanges, furnitureText, settle } from "../furniture/settle";
import { deriveLevelGeometry, openingHostIntervals } from "../geometry/derive";
import { EPS, roundToPrecision } from "../geometry/numeric";
import { levelKeepOut, levelStairRects } from "../geometry/stairs";
import type { Rect } from "../geometry/vector";
import { axialParam, type WallAxis } from "../geometry/walls";
import { DOOR_PRESET } from "../plan/defaults";
import { storeyName } from "../plan/levels";
import type { Id, Level, PlanDocument, Room, RoomType } from "../plan/types";
import { roomBounds, roomConnections, roomRegion, roomWalls } from "./analysis";
import { addMissingWindows, roomList } from "./fillFloor";
import { hangDoor, reached } from "./moveDoors";
import { ROOM_RULES } from "./roomRules";

/**
 * Takes an extension up a storey (or down one) and makes the house work with
 * it. A new storey is a bedroom off the landing. Where a room stands between
 * the two, the landing runs on along one side of it, as in a real two-storey
 * extension; where there's no space for that, the new room opens off the one
 * it's behind and serves it. A bedroom left with no window moves out into the
 * extension, and the room it was becomes its dressing room.
 */

export type RaisedExtension =
  | { ok: true; document: PlanDocument; /** The new storeys' rooms. */ roomIds: Id[]; /** What's up there and what changed for it, in sentences; empty when storeys only came off. */ text: string }
  | { ok: false; issues: PlanIssue[] };

/** The least clear width of a landing running on past a room, m. */
const PASSAGE = 1;
const INSIDE_WALL = 0.1;
/** A room smaller than this is better as a dressing room off the one beside it than as a reason to take space from it, m². */
const WORTH_A_PASSAGE = 8;
const BEDROOM = (t: RoomType | undefined) => t === "bedroom" || t === "primary_bedroom";

interface Way {
  document: PlanDocument;
  text: string;
  cost: number;
  /** The text already says what's wrong with the new room. */
  told?: boolean;
}

const apply = (doc: PlanDocument, commands: readonly PlanCommand[], prefix: string): PlanDocument | null => {
  let next = doc;
  for (const [i, command] of commands.entries()) {
    const result = applyCommand(next, { idPrefix: `${prefix}${i}`, ...command });
    if (!result.ok) return null;
    next = result.document;
  }
  return next;
};

const areaOf = (level: Level, id: Id) => roomRegion(level, id)?.clearArea ?? 0;
const namesIn = (doc: PlanDocument, but: Id) => new Set([...doc.levels, ...(doc.basement ? [doc.basement] : [])].flatMap((l) => Object.values(l.rooms).filter((r) => r.id !== but).map((r) => r.name.toLowerCase())));

/** "Bedroom 3", "Study", "Dressing room 2": the next of its kind in the house. */
function nextName(doc: PlanDocument, type: RoomType, but: Id): string {
  const base = { bedroom: "Bedroom", office: "Study", storage: "Store" }[type as string] ?? "Dressing room";
  const taken = namesIn(doc, but);
  for (let n = type === "bedroom" && [...taken].some((t) => t.includes("bedroom")) ? 2 : 1; ; n++) {
    const name = n === 1 && type !== "bedroom" ? base : `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** What a room off the landing is big enough to be. */
function bestUse(level: Level, roomId: Id): RoomType {
  const b = roomBounds(level, roomId);
  const narrow = b ? Math.min(b.maxX - b.minX, b.maxY - b.minY) : 0;
  const area = areaOf(level, roomId);
  return (["bedroom", "office"] as const).find((t) => narrow >= ROOM_RULES[t].minWidth - EPS && area >= ROOM_RULES[t].minArea - EPS) ?? "storage";
}

const doorInto = (level: Level, x: ExtensionParts) => Object.values(level.openings).find((o) => o.wallId === x.innerWallId && o.kind === "door");
const roomBefore = (level: Level, x: ExtensionParts): Room | null => {
  const door = doorInto(level, x);
  return door ? roomBehind(level, x.innerWallId, door.offset + door.width / 2) : null;
};

const named = (doc: PlanDocument, roomId: Id, type: RoomType): PlanCommand => ({ type: "updateRoom", roomId, changes: { type, name: nextName(doc, type, roomId) } });

/** The storey as it was put up: off the landing already, or through the room it's behind. */
function asBuilt(doc: PlanDocument, k: number, x: ExtensionParts, prefix: string): Way | null {
  const level = doc.levels[k];
  const from = roomBefore(level, x);
  const id = x.extension.roomId;
  // A bedroom's own rooms can lead on to one more; from anywhere else it's whatever it's big enough for.
  const use = from && (BEDROOM(from.type) || from.type === "ensuite" || from.type === "dressing") ? "dressing" : bestUse(level, id);
  const shared = from?.type === "bathroom" || from?.type === "wc";
  const next = apply(doc, [named(doc, id, use)], prefix);
  if (!next) return null;
  const name = next.levels[k].rooms[id].name;
  return { document: next, cost: 0, told: shared, text: shared ? `${name} opens off ${from!.name}, the only room behind it. Slide the extension along until it reaches the landing or a bedroom.` : from ? `${name} opens off ${from.name}.` : `${name} has no space for a door into the house.` };
}

/** A bedroom whose window the extension covers moves out into it, and the old room is what you walk through. */
function movedOut(doc: PlanDocument, k: number, x: ExtensionParts, prefix: string): Way | null {
  const level = doc.levels[k];
  const from = roomBefore(level, x);
  const id = x.extension.roomId;
  if (!from || !BEDROOM(from.type) || from.locked || !ROOM_RULES[from.type] || bestUse(level, id) !== "bedroom") return null;
  const dressing: PlanCommand = { type: "updateRoom", roomId: from.id, changes: { type: "dressing", name: nextName(doc, "dressing", from.id) } };
  const held = furnitureInRoom(level, from.id).map((f) => f.id);
  const bed: PlanCommand = { type: "updateRoom", roomId: id, changes: { type: from.type, name: from.name, ...(from.wallColour ? { wallColour: from.wallColour } : {}), ...(from.floorMaterial ? { floorMaterial: from.floorMaterial } : {}) } };
  const next = apply(doc, [dressing, bed, ...(held.length ? [{ type: "replaceFurniture" as const, levelId: level.id, remove: held, add: [] }] : [])], prefix);
  if (!next) return null;
  const fitted = held.length ? furnish(next, k, from.id, `${prefix}d`) : next;
  return { document: fitted, cost: 1, text: `The extension covers ${from.name}'s window, so ${from.name} moves out into it and the old room becomes ${next.levels[k].rooms[from.id].name}.` };
}

const furnish = (doc: PlanDocument, k: number, roomId: Id, prefix: string): PlanDocument => {
  const level = doc.levels[k];
  const made = furnishRoom(level, roomId, prefix, { keepOut: levelKeepOut(doc, level.id) });
  if (!made?.items.length) return doc;
  return apply(doc, [{ type: "replaceFurniture", levelId: level.id, remove: made.remove, add: made.items }], prefix) ?? doc;
};

/** The ways the landing can run on beside a room to the wall behind the storey. */
function passages(doc: PlanDocument, k: number, x: ExtensionParts, prefix: string): Way[] {
  const level = doc.levels[k];
  const axes = deriveLevelGeometry(level).axes;
  const inner = axes.get(x.innerWallId);
  if (!inner || inner.orientation === "oblique") return [];
  const horizontal = inner.orientation === "horizontal";
  const [lo, hi] = [inner.min, inner.max];
  const out: Way[] = [];
  let n = 0;
  for (const room of Object.values(level.rooms)) {
    if (room.type === "hall" || room.locked || room.id === x.extension.roomId) continue;
    const walls = roomWalls(level, room.id);
    const bounds = roomBounds(level, room.id);
    if (!bounds || !walls.some((w) => w.wallId === x.innerWallId)) continue;
    const [a, b] = horizontal ? [bounds.minX, bounds.maxX] : [bounds.minY, bounds.maxY];
    for (const hall of Object.values(level.rooms).filter((r) => r.type === "hall" && !r.locked)) {
      const faces = roomWalls(level, hall.id);
      for (const w of walls) {
        const axis = axes.get(w.wallId);
        const across = axis && !w.external && w.wallId !== x.innerWallId && axis.orientation === inner.orientation && faces.find((f) => f.wallId === w.wallId && f.side !== w.side);
        if (!axis || !across) continue;
        const half = axis.wall.thickness / 2;
        // Against one side wall of the room or the other, where the landing and the extension both reach.
        for (const end of [-1, 1]) {
          const side = end < 0 ? a : b;
          const clear: [number, number] = end < 0 ? [side, side + PASSAGE] : [side - PASSAGE, side];
          if (clear[0] < lo + x0(inner) - EPS || clear[1] > hi - x0(inner) + EPS) continue;
          if (clear[0] < across.from - EPS || clear[1] > across.to + EPS) continue;
          const wallAt = end < 0 ? side - sideWall(axes, horizontal, side, -1) : side + sideWall(axes, horizontal, side, 1);
          const edge = end < 0 ? [wallAt, clear[1] + half] : [clear[0] - half, wallAt];
          const made = passage(doc, k, x, room, hall, axis, horizontal, edge as [number, number], clear, inner.line, `${prefix}${n++}`);
          if (made) out.push(made);
        }
      }
    }
  }
  return out;
}

/** How far the extension's side walls stand in along the wall behind it, as seen from inside the house: nothing, as its own walls are outside. */
const x0 = (inner: WallAxis) => inner.wall.thickness / 2 - INSIDE_WALL / 2;

/** From a room's side face to the centre of the wall there. */
function sideWall(axes: ReadonlyMap<Id, WallAxis>, horizontal: boolean, face: number, sign: number): number {
  for (const axis of axes.values()) {
    if ((axis.orientation === "vertical") !== horizontal || axis.orientation === "oblique") continue;
    if (Math.abs(axis.line - (sign * axis.wall.thickness) / 2 - face) < 0.006) return axis.wall.thickness / 2;
  }
  return INSIDE_WALL / 2;
}

function passage(doc: PlanDocument, k: number, x: ExtensionParts, room: Room, hall: Room, axis: WallAxis, horizontal: boolean, [p, q]: [number, number], clear: readonly [number, number], line: number, prefix: string): Way | null {
  const before = doc.levels[k];
  const at = (v: number) => roundToPrecision(Math.abs(v - (horizontal ? axis.start.x : axis.start.y)));
  const [from, to] = [at(p), at(q)].sort((a, b) => a - b);
  const way: Rect = horizontal ? { minX: clear[0], maxX: clear[1], minY: Math.min(axis.line, line), maxY: Math.max(axis.line, line) } : { minX: Math.min(axis.line, line), maxX: Math.max(axis.line, line), minY: clear[0], maxY: clear[1] };
  if (levelStairRects(doc, before.id).some((r) => Math.min(r.maxX, way.maxX) - Math.max(r.minX, way.minX) > EPS && Math.min(r.maxY, way.maxY) - Math.max(r.minY, way.minY) > EPS)) return null;
  const inTheWay = Object.values(before.openings).filter((o) => o.wallId === axis.wallId && o.offset < to - EPS && o.offset + o.width > from + EPS);
  const old = Object.values(before.openings).filter((o) => o.wallId === x.innerWallId);
  let next = apply(
    doc,
    [
      ...[...inTheWay, ...old].map((o): PlanCommand => ({ type: "deleteOpening", openingId: o.id })),
      { type: "recessWall", levelId: before.id, wallId: axis.wallId, from: Math.max(from, 0), to: Math.min(to, axis.length), line },
    ],
    `${prefix}r`,
  );
  if (!next) return null;
  let level = next.levels[k];
  // No room was lost, split or added on the way.
  if (Object.keys(before.rooms).sort().join() !== Object.keys(level.rooms).sort().join()) return null;
  if (!roomConnections(level, room.id).some((c) => c.kind === "door" && c.target.kind === "room")) {
    const hung = hangDoor(next, k, hall.id, room.id, `${prefix}door`, levelStairRects(next, before.id));
    if (!hung) return null;
    next = hung.document;
    level = next.levels[k];
  }
  // The way into the extension, at the end of the passage.
  const now = extensionStoreys(next, x.extension.id)[k];
  const inner = now && deriveLevelGeometry(level).axes.get(now.innerWallId);
  if (!inner) return null;
  const [s, e] = [way.minX, way.maxX].map((v, i) => axialParam(inner, horizontal ? { x: v, y: line } : { x: line, y: i ? way.maxY : way.minY })).sort((a, b) => a - b);
  const gap = openingHostIntervals(deriveLevelGeometry(level), now.innerWallId).map(([a, b]): [number, number] => [Math.max(a, s), Math.min(b, e)]).sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
  if (!gap || gap[1] - gap[0] < 0.75) return null;
  const width = roundToPrecision(Math.min(DOOR_PRESET.width, gap[1] - gap[0]));
  const use = bestUse(level, x.extension.roomId);
  next = apply(
    next,
    [
      { type: "addOpening", levelId: level.id, opening: { id: `${prefix}in`, wallId: now.innerWallId, kind: "door", offset: roundToPrecision((gap[0] + gap[1] - width) / 2), width, height: Math.min(DOOR_PRESET.height, level.walls[now.innerWallId].height - 0.05), hinge: "start", swingSide: "left" } },
      named(next, x.extension.roomId, use),
    ],
    `${prefix}i`,
  );
  if (!next) return null;
  level = next.levels[k];
  const was = reached(before, hall.id);
  const reach = reached(level, hall.id);
  if (![...was].every((id) => reach.has(id)) || !reach.has(x.extension.roomId)) return null;
  const rule = ROOM_RULES[room.type];
  const b = roomBounds(level, room.id)!;
  const area = areaOf(level, room.id);
  if (Math.min(b.maxX - b.minX, b.maxY - b.minY) < rule.minWidth - EPS || area < rule.minArea - EPS) return null;
  const settled = settle(doc, next, `${prefix}s`);
  const moved = furnitureText(furnitureChanges(next, settled));
  const taken = areaOf(before, room.id) - area;
  return { document: settled, cost: 0.5 + taken * 0.05, text: `${level.rooms[x.extension.roomId].name} opens off ${hall.name}, which now runs on past ${room.name}: that leaves ${room.name} ${area.toFixed(1)} m².${moved ? ` ${moved}` : ""}` };
}

/** How many things a storey leaves wrong with the house that weren't before, and which. */
function newFaults(known: ReadonlyMap<string, string>, doc: PlanDocument): Array<[key: string, text: string]> {
  return [...layoutFaults(doc)].filter(([key]) => !known.has(key));
}

/** Makes one new storey part of the floor it's on. */
function fitOut(before: PlanDocument, doc: PlanDocument, k: number, x: ExtensionParts, prefix: string): Way {
  const known = layoutFaults(before);
  const level = doc.levels[k];
  const from = roomBefore(level, x);
  const wanted = areaOf(level, x.extension.roomId) >= WORTH_A_PASSAGE;
  const ways = [asBuilt(doc, k, x, `${prefix}a`), movedOut(doc, k, x, `${prefix}b`), ...(from?.type === "hall" ? [] : passages(doc, k, x, `${prefix}c`))].filter((w): w is Way => !!w);
  const judged = ways
    .map((way, i) => {
      // A room whose window the extension covers gets another where it has an outside wall left.
      const dark = new Set(Object.keys(way.document.levels[k].rooms).filter((id) => id !== x.extension.roomId && layoutFaults(way.document).has(`${id}:dark`) && !known.has(`${id}:dark`)));
      const document = dark.size ? addMissingWindows(way.document, level.id, `${prefix}w${i}`, dark) : way.document;
      if (validateDocument(document).length) return null;
      const faults = newFaults(known, document);
      const room = document.levels[k].rooms[x.extension.roomId];
      // Somewhere to sleep off the landing is what most people build up for.
      const cost = way.cost + faults.length * 4 + (wanted && room.type === "dressing" ? 2 : 0);
      return { document, cost, text: [way.text, ...faults.filter(([key]) => !way.told || !key.startsWith(`${room.id}:`)).map(([, t]) => t)].join(" ") };
    })
    .filter((w) => !!w)
    .sort((a, b) => a.cost - b.cost);
  const best = judged[0];
  return best ? { ...best, document: furnish(best.document, k, x.extension.roomId, `${prefix}f`) } : { document: doc, cost: Infinity, text: "" };
}

/** An extension with this many storeys, its new ones ready to use. `changes` are made to it in the same step. */
export function raiseExtension(doc: PlanDocument, id: Id, storeys: number, idPrefix: string, changes: Omit<ExtensionChanges, "storeys"> = {}): RaisedExtension {
  const had = extensionStoreys(doc, id).length;
  const result = applyCommand(doc, { type: "updateExtension", extensionId: id, changes: { ...changes, storeys }, idPrefix: `${idPrefix}x` });
  if (!result.ok) return { ok: false, issues: result.issues };
  let next = result.document;
  const roomIds: Id[] = [];
  const text: string[] = [];
  const known = applyCommand(doc, { type: "updateExtension", extensionId: id, changes, idPrefix: `${idPrefix}y` });
  const before = known.ok ? known.document : doc;
  for (let k = had; k < storeys; k++) {
    const x = extensionStoreys(next, id)[k];
    const made = fitOut(before, next, k, x, `${idPrefix}${k}`);
    next = made.document;
    roomIds.push(x.extension.roomId);
    if (made.text) text.push(`On the ${storeyName(k).toLowerCase()}: ${made.text}`);
  }
  return { ok: true, document: next, roomIds, text: text.join(" ") };
}

/** The names of the rooms on the storeys of an extension, from the ground up. */
export const extensionRoomNames = (doc: PlanDocument, id: Id): string => roomList(extensionStoreys(doc, id).map((x, k) => doc.levels[k].rooms[x.extension.roomId].name));
