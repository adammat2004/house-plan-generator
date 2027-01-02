import { floorsOf } from "../plan/levels";
import type { PlanCommand } from "../commands";
import { floorFor } from "../design/program";
import { ELEMENT_LABEL, ELEMENT_LIMITS, WINDOW_STYLE_LABEL, inRoof } from "../exterior/catalog";
import { raiseExtension } from "../design/extensionStoreys";
import { extensionById, extensionParts, extensionSetback, extensionStoreys, extensionWallIds, storeysOf, wingsOf, type ExtensionParts } from "../exterior/extensions";
import { compassSide, rearSideOf, type StreetSide } from "../exterior/facing";
import { furnishRoom } from "../furniture/furnish";
import { furnitureInRoom } from "../furniture/layout";
import { deriveLevelGeometry } from "../geometry/derive";
import type { EnvelopeSide } from "../geometry/envelope";
import { roundToPrecision } from "../geometry/numeric";
import { levelKeepOut } from "../geometry/stairs";
import type { ExteriorElement, Id, Level, NewElement, PlanDocument, Room, RoomType, Window } from "../plan/types";
import { placeBalcony, roomTypeBehind } from "../exterior/balcony";
import { ACROSS, bayFit } from "./bays";
import { fitOn, runAll, wallsFacing } from "./exteriorTools";
import { markLike } from "./houseStyle";
import { frontDoorCommands } from "./frontDoor";
import { frontWindowCommands } from "./frontWindows";
import { addGarageOn, darkRooms } from "./garage";
import { sameFinishes, type SameWalls } from "./keepOutside";

/**
 * What a person chose for their house, put onto a new layout of it: the
 * outside side by side (as seen from the street, so a house that turned
 * keeps its front), and the insides room by room. Whatever has nowhere to go
 * is left out and named, never squeezed in.
 */

export interface CarriedOver {
  document: PlanDocument;
  /** Short phrases: "the porch", "sash windows". */
  kept: string[];
  /** The same, with why where there's a reason to give. */
  lost: string[];
}

const SIDES: StreetSide[] = ["front", "back", "left", "right"];
/** From this share of a front, a porch is a veranda, and grows or shrinks with the house. */
const VERANDA = 0.6;
/** The least of its old width an extension may be cut to, to go on a shorter wall. */
const NARROWEST = 0.7;

const where = (side: StreetSide) => (side === "front" || side === "back" ? `at the ${side}` : `on the ${side}`);

/** A side of a floor's own walls (extensions left out), measured left to right as seen facing it. */
interface Face {
  walls: Array<{ id: Id; length: number; start: number; dir: 1 | -1 }>;
  lo: number;
  hi: number;
}

function faceOf(level: Level, side: EnvelopeSide): Face | null {
  const own = extensionWallIds(level);
  const axes = deriveLevelGeometry(level).axes;
  const walls = wallsFacing(level, side)
    .filter((id) => !own.has(id))
    .map((id) => {
      const axis = axes.get(id)!;
      const [start, end] = [ACROSS[side](axis.start), ACROSS[side](axis.end)];
      return { id, length: axis.length, start, dir: (end > start ? 1 : -1) as 1 | -1 };
    });
  if (!walls.length) return null;
  const ends = walls.flatMap((w) => [w.start, w.start + w.dir * w.length]);
  return { walls, lo: Math.min(...ends), hi: Math.max(...ends) };
}

/** Where something stands along a side: 0 at its left end, 1 at its right. */
function shareAlong(face: Face, wallId: Id, centre: number): number {
  const wall = face.walls.find((w) => w.id === wallId);
  if (!wall || face.hi <= face.lo) return 0.5;
  return (wall.start + wall.dir * centre - face.lo) / (face.hi - face.lo);
}

/** The places something `width` wide can go on a side, one for each wall, nearest to `share` of the way along first. */
function spotsAt(face: Face, share: number, width: number, taken: (wallId: Id) => Array<readonly [number, number]>): Array<{ wallId: Id; offset: number }> {
  const target = face.lo + share * (face.hi - face.lo);
  return face.walls
    .flatMap((w) => {
      if (w.length < width) return [];
      const offset = fitOn(w.length, width, (target - w.start) * w.dir, taken(w.id));
      return offset === null ? [] : [{ wallId: w.id, offset, away: Math.abs(w.start + w.dir * (offset + width / 2) - target) }];
    })
    .sort((a, b) => a.away - b.away);
}

/** The most used value among weighted ones, and whether there were others. */
function most<T>(items: Array<{ key: string; value: T; weight: number }>): { value: T; mixed: boolean } | null {
  const sums = new Map<string, { value: T; weight: number }>();
  for (const i of items) sums.set(i.key, { value: i.value, weight: (sums.get(i.key)?.weight ?? 0) + i.weight });
  const ranked = [...sums.values()].sort((a, b) => b.weight - a.weight);
  return ranked.length ? { value: ranked[0].value, mixed: ranked.length > 1 } : null;
}

const frontDoorOn = (level: Level, wallId: Id) => Object.values(level.openings).find((o) => o.wallId === wallId && o.kind === "door" && !o.garage);
const windowsOn = (level: Level, side: EnvelopeSide): Window[] => {
  const walls = new Set(faceOf(level, side)?.walls.map((w) => w.id));
  return Object.values(level.openings).filter((o): o is Window => o.kind === "window" && walls.has(o.wallId));
};

/**
 * The outside of `from` put onto `to`, a new layout of the same house with no extensions yet. With `same`, the two
 * have the same outside walls and `to` has its windows and doors back already, so the rest goes exactly where it was.
 */
export function carryExterior(from: PlanDocument, to: PlanDocument, idPrefix: string, roofForm?: "flat" | "hipped" | "gabled", same?: SameWalls | null): CarriedOver & { rooms: Array<{ from: Id; to: Id }> } {
  const kept: string[] = [];
  const lost: string[] = [];
  const rooms: Array<{ from: Id; to: Id }> = [];
  const [was, now] = [rearSideOf(from.levels[0]), rearSideOf(to.levels[0])];
  let doc = to;
  let step = 0;
  /** Goes in the id of what came with a style, so the next style still takes it off. */
  let mark = "";
  const run = (commands: PlanCommand[]): boolean => {
    if (!commands.length) return false;
    const result = runAll(doc, commands, `${idPrefix}k${step++}-${mark}`);
    if (result.ok) doc = result.document;
    return result.ok;
  };
  /** The old floor a new one takes after: its own, or the top one for a floor the house didn't have. */
  const model = (i: number) => from.levels[Math.min(i, from.levels.length - 1)];

  // The way in stays on the street side.
  if (wallsFacing(from.levels[0], compassSide("front", was)).some((id) => frontDoorOn(from.levels[0], id))) run(frontDoorCommands(doc.levels[0], `${idPrefix}front-door`));

  // Extensions first: they change which walls there are.
  for (const x of extensionParts(from.levels[0])) {
    const side = SIDES.find((s) => compassSide(s, was) === x.facing)!;
    const room = from.levels[0].rooms[x.extension.roomId];
    const name = room.type === "garage" ? room.name.toLowerCase() : "extension";
    const built = carryExtension(from.levels[0], x, side, doc, compassSide(side, now), `${idPrefix}x${step++}-`);
    if (typeof built === "string") {
      lost.push(`the ${name} ${where(side)} (${built})`);
      continue;
    }
    doc = built.document;
    rooms.push({ from: room.id, to: built.roomId });
    kept.push(`the ${name}`);
    // Its upper storeys go back up with it, fitted to the new floors, as high as the new house goes.
    const old = extensionStoreys(from, x.extension.id);
    if (old.length < 2) continue;
    const id = Object.values(doc.levels[0].extensions ?? {}).find((e) => e.roomId === built.roomId)!.id;
    const raised = raiseExtension(doc, id, Math.min(old.length, doc.levels.length), `${idPrefix}x${step++}-`, { height: old.at(-1)!.height });
    if (raised.ok) {
      doc = raised.document;
      raised.roomIds.forEach((to, k) => rooms.push({ from: old[k + 1].extension.roomId, to }));
      const parts = extensionStoreys(doc, id);
      const faces = parts.slice(1).flatMap((p, k): PlanCommand[] => {
        const wall = from.levels[k + 1].walls[old[k + 1].frontWallId];
        return wall.finish ? [{ type: "setWallFinish", wallIds: [p.sideAId, p.frontWallId, p.sideBId], finish: wall.finish, colour: wall.finishColour ?? null }] : [];
      });
      run(faces);
    }
    if (storeysOf(doc, id) < old.length) lost.push(`the upper storey of the ${name} ${where(side)}`);
  }

  // Wall finishes, floor by floor and side by side.
  let faced = false;
  const mixedOn = new Set<StreetSide>();
  const upstairs = new Set<string>();
  const finishOf = (level: Level, side: StreetSide, rear: EnvelopeSide) =>
    most((faceOf(level, compassSide(side, rear))?.walls ?? []).map((w) => ({ key: `${level.walls[w.id].finish}|${level.walls[w.id].finishColour}`, value: level.walls[w.id], weight: w.length })));
  doc.levels.forEach((_, i) => {
    if (same) {
      if (run(sameFinishes(from.levels[i], same[i]))) faced = true;
      return;
    }
    for (const side of SIDES) {
      const finish = finishOf(model(i), side, was);
      if (finish?.mixed && i < from.levels.length) mixedOn.add(side);
      if (!finish?.value.finish) continue;
      const walls = faceOf(doc.levels[i], compassSide(side, now))?.walls.map((w) => w.id) ?? [];
      if (run([{ type: "setWallFinish", wallIds: walls, finish: finish.value.finish, colour: finish.value.finishColour ?? null }])) faced = true;
    }
  });
  for (const level of from.levels.slice(doc.levels.length)) for (const side of SIDES) if (finishOf(level, side, was)?.value.finish) upstairs.add(level.name.toLowerCase());
  if (faced) kept.push("the wall finishes");
  if (mixedOn.size) lost.push(`the second wall finish ${[...mixedOn].map(where).join(" and ")} (each side now has one)`);
  if (upstairs.size) lost.push(`the wall finish on the ${[...upstairs].join(" and ")} (that floor is gone)`);

  // A row of matching windows across the front is a front someone chose (a matched photo); the new rooms get the same row.
  const front = compassSide("front", now);
  doc.levels.forEach((_, i) => {
    if (same || i >= from.levels.length) return;
    const old = windowsOn(from.levels[i], compassSide("front", was)).filter((w) => !w.bay);
    const row = old.length > 1 && old.every((w) => Math.abs(w.width - old[0].width) < 0.01 && w.sillHeight === old[0].sillHeight);
    if (!row || windowsOn(doc.levels[i], front).length >= old.length) return;
    run(frontWindowCommands(doc.levels[i], front, old.length, old.some((w) => w.shutters), `${idPrefix}w${i}-`).commands);
  });
  const styled = new Set<string>();
  doc.levels.forEach((_, i) => {
    if (same) return;
    for (const side of SIDES) {
      const old = windowsOn(model(i), compassSide(side, was));
      const style = most(old.map((w) => ({ key: w.style ?? "", value: w.style, weight: 1 })))?.value;
      const shutters = old.filter((w) => w.shutters).length * 2 > old.filter((w) => !w.bay).length;
      if (!style && !shutters) continue;
      const windows = windowsOn(doc.levels[i], compassSide(side, now));
      if (!run(windows.map((w) => ({ type: "updateOpening", openingId: w.id, changes: { ...(style ? { style } : {}), ...(shutters ? { shutters: true } : {}) } })))) continue;
      if (style) styled.add(`the ${WINDOW_STYLE_LABEL[style].toLowerCase()} windows`);
      if (shutters) styled.add("the shutters");
    }
  });
  kept.push(...styled);

  // Bay windows, each made of the new window nearest to where it was.
  const bays = { made: 0, all: 0 };
  from.levels.forEach((level, i) => {
    for (const side of SIDES) {
      const face = faceOf(level, compassSide(side, was));
      for (const w of face ? windowsOn(level, compassSide(side, was)).filter((o) => o.bay) : []) {
        bays.all++;
        const next = doc.levels[i];
        const target = next && faceOf(next, compassSide(side, now));
        if (!target) continue;
        const share = shareAlong(face!, w.wallId, w.offset + w.width / 2);
        const fit = bayFit(next, compassSide(side, now), { over: target.lo + share * (target.hi - target.lo) }, new Set(), side === "front" && i === 0, w.width);
        if (fit && run([fit.command])) bays.made++;
      }
    }
  });
  if (bays.made) kept.push(bays.made === 1 ? "the bay window" : `${bays.made} bay windows`);
  if (bays.made < bays.all) lost.push(`${bays.all - bays.made === 1 ? "a bay window" : `${bays.all - bays.made} bay windows`} (no window there has the room)`);

  // Porches, chimneys, dormers and anything else that stands on an outside wall.
  const tally = new Map<string, { label: string; kept: number; lost: Map<string, number> }>();
  from.levels.forEach((level, i) => {
    for (const element of Object.values(level.elements ?? {})) {
      const side = SIDES.find((s) => faceOf(level, compassSide(s, was))?.walls.some((w) => w.id === element.wallId));
      const label = ELEMENT_LABEL[element.kind].toLowerCase();
      const entry = tally.get(element.kind) ?? { label, kept: 0, lost: new Map<string, number>() };
      tally.set(element.kind, entry);
      const onTop = inRoof(element.kind);
      const target = onTop ? doc.levels.length - 1 : i;
      const wallId = same?.[i].get(element.wallId);
      mark = markLike(element.id);
      const why = wallId && standsAsItWas(element, wallId, doc.levels[i])
        ? null
        : side
        ? placeElement(level, element, compassSide(side, was), doc, target, compassSide(side, now), run, `${idPrefix}b${step++}-`)
        : "the extension it stood on has changed";
      mark = "";
      if (why === null) entry.kept++;
      else {
        const reason = `${side ? `${where(side)} ` : ""}(${why})`;
        entry.lost.set(reason, (entry.lost.get(reason) ?? 0) + 1);
      }
    }
  });
  const counted = (label: string, n: number) => (n === 1 ? `the ${label}` : `${n} ${label === "porch" ? "porches" : `${label}s`}`);
  for (const t of tally.values()) {
    if (t.kept) kept.push(counted(t.label, t.kept));
    for (const [reason, n] of t.lost) lost.push(`${counted(t.label, n)} ${reason}`);
  }

  // Wings with a roof of their own.
  from.levels.forEach((level, i) => {
    for (const [wallId, roof] of Object.entries(level.wingRoofs ?? {})) {
      const wing = wingsOf(level).find((w) => w.wallId === wallId);
      const side = wing && SIDES.find((s) => compassSide(s, was) === wing.facing);
      const next = side && doc.levels[i] && wingsOf(doc.levels[i]).find((w) => w.facing === compassSide(side, now));
      if (next && run([{ type: "setWingRoof", wallId: next.wallId, roof }])) kept.push("the wing's own roof");
      else lost.push("the wing's own roof (there's no wing there now)");
    }
  });
  return { document: doc, kept, lost, rooms };

  /** Puts an element back on the same stretch of the same wall; a balcony only where the door onto it is still there. */
  function standsAsItWas(element: ExteriorElement, wallId: Id, level: Level): boolean {
    if (element.kind === "balcony" && !Object.values(level.openings).some((o) => o.kind === "door" && o.wallId === wallId && o.offset < element.offset + element.width && o.offset + o.width > element.offset)) return false;
    return run([{ type: "addElement", levelId: level.id, element: { ...element, wallId } as NewElement }]);
  }

  function carryExtension(old: Level, x: ExtensionParts, side: StreetSide, target: PlanDocument, facing: EnvelopeSide, prefix: string): { document: PlanDocument; roomId: Id } | string {
    const room = old.rooms[x.extension.roomId];
    const finish = old.walls[x.frontWallId].finish;
    const colour = old.walls[x.frontWallId].finishColour;
    const furnished = furnitureInRoom(old, room.id).length > 0;
    const finishUp = (made: PlanDocument, id: Id, roomId: Id) => {
      const parts = extensionById(made.levels[0], id)!;
      const items = furnished ? (furnishRoom(made.levels[0], roomId, `${prefix}fur`, { keepOut: levelKeepOut(made, made.levels[0].id) })?.items ?? []) : [];
      const extra: PlanCommand[] = [
        ...(finish ? [{ type: "setWallFinish" as const, wallIds: [parts.sideAId, parts.frontWallId, parts.sideBId], finish, colour: colour ?? null }] : []),
        ...(items.length ? [{ type: "replaceFurniture" as const, remove: [], add: items, levelId: made.levels[0].id }] : []),
      ];
      const done = runAll(made, extra, `${prefix}u-`);
      return { document: done.ok ? done.document : made, roomId };
    };
    const door = Object.values(old.openings).find((o) => o.kind === "door" && o.garage && [x.sideAId, x.sideBId].includes(o.wallId));
    if (room.type === "garage" && door && (side === "left" || side === "right")) {
      const roof = x.extension.roof.form === "lean_to" ? roofForm : x.extension.roof.form;
      const built = addGarageOn(target, prefix, side, door.width > 4 ? 2 : 1, roof);
      return built.ok ? finishUp(built.document, `${prefix}garage`, built.roomId) : built.message;
    }
    const oldFace = faceOf(old, x.facing);
    const face = faceOf(target.levels[0], facing);
    if (!oldFace || !face) return "there's no wall there now";
    const host = oldFace.walls.find((w) => w.id === x.hostWallId);
    const share = host ? shareAlong(oldFace, host.id, x.offset + x.width / 2) : 0.5;
    const before = darkRooms(target.levels[0]);
    const thickness = (id: Id) => target.levels[0].walls[id].thickness;
    let why = "no wall there is long enough";
    for (const wall of [...face.walls].sort((a, b) => b.length - a.length)) {
      const gap = extensionSetback(thickness(wall.id)) - thickness(wall.id) / 2;
      const room_ = wall.length - 2 * gap;
      const width = roundToPrecision(Math.min(x.width, room_));
      if (width < x.width * NARROWEST) continue;
      const wanted = (face.lo + share * (face.hi - face.lo) - wall.start) * wall.dir - width / 2;
      const places = Array.from({ length: Math.floor((room_ - width) / 0.5) + 1 }, (_, i) => gap + i * 0.5).concat(Math.min(Math.max(wanted, gap), gap + room_ - width));
      places.sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted));
      for (const offset of places) {
        const id = `${prefix}extension`;
        const put = runAll(target, [{ type: "addExtension", extension: { id, wallId: wall.id, width, offset: roundToPrecision(offset), depth: x.depth, height: x.height, roof: x.extension.roof } }], prefix);
        if (!put.ok) {
          why = put.message.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase());
          continue;
        }
        const made = put.document.levels[0];
        const { roomId, covered } = made.extensions![id];
        if ([...darkRooms(made)].some((r) => r !== roomId && !before.has(r))) {
          why = "it would cover a room's only window";
          continue;
        }
        if (side === "front" && covered?.openings.some((o) => o.kind === "door" && !o.garage)) {
          why = "it would cover the front door";
          continue;
        }
        const named = runAll(put.document, [{ type: "updateRoom", roomId, changes: { type: room.type, name: room.name, ...(room.floorMaterial ? { floorMaterial: room.floorMaterial } : {}) } }], `${prefix}n-`);
        return finishUp(named.ok ? named.document : put.document, id, roomId);
      }
    }
    return why;
  }
}

/** Puts one element on a side of the new house where it stood on the old; why not, or null when it's on. */
function placeElement(old: Level, element: ExteriorElement, oldSide: EnvelopeSide, doc: PlanDocument, target: number, side: EnvelopeSide, run: (commands: PlanCommand[]) => boolean, doorPrefix: string): string | null {
  const level = doc.levels[target];
  if (!level) return "that floor is gone";
  const face = faceOf(level, side);
  const oldFace = faceOf(old, oldSide)!;
  if (!face) return "there's no wall there now";
  if (element.kind === "balcony") {
    // Off a room like the one it was off, with doors made for it there.
    const like = roomTypeBehind(old, element.wallId, element.offset + element.width / 2);
    const spot = placeBalcony(doc, level, { walls: [face.walls.map((w) => w.id)], ...(like ? { like } : {}), width: element.width, depth: element.depth, ...(element.balustrade ? { balustrade: element.balustrade } : {}) }, doorPrefix);
    return typeof spot !== "string" && run(spot.commands) ? null : "no room there suits one";
  }
  let width = element.width;
  let share = shareAlong(oldFace, element.wallId, element.offset + element.width / 2);
  if (element.kind === "porch") {
    const { min, max } = ELEMENT_LIMITS.porch.width;
    if (width >= VERANDA * (oldFace.hi - oldFace.lo)) width = Math.min(max, Math.max(min, roundToPrecision((width / (oldFace.hi - oldFace.lo)) * (face.hi - face.lo))));
    const over = Object.values(old.openings).some((o) => o.wallId === element.wallId && o.kind === "door" && !o.garage && o.offset < element.offset + element.width && o.offset + o.width > element.offset);
    if (over) {
      const door = face.walls.map((w) => frontDoorOn(level, w.id)).find(Boolean);
      if (!door) return "there's no door on that side now";
      share = shareAlong(face, door.wallId, door.offset + door.width / 2);
    }
  }
  const standing = Object.values(level.elements ?? {}).filter((e) => (inRoof(e.kind)) === (inRoof(element.kind)));
  const taken = (wallId: Id) => [
    ...standing.filter((e) => e.wallId === wallId).map((e) => [e.offset, e.offset + e.width] as const),
    ...(element.kind === "chimney" ? Object.values(level.openings).filter((o) => o.wallId === wallId).map((o) => [o.offset, o.offset + o.width] as const) : []),
  ];
  for (const spot of spotsAt(face, share, width, taken)) {
    const { id: _id, ...rest } = element;
    void _id;
    if (run([{ type: "addElement", levelId: level.id, element: { ...rest, ...spot, width } as NewElement }])) return null;
  }
  return "no free stretch of wall for it";
}

/** Names the planners and tools give rooms; anything else is a name someone chose. */
const USUAL_NAME = /^(kitchen( \/ living)?( \/ dining)?|dining( room)?|living( room)?|snug|utility( room)?|office|study|garage|master bedroom|primary bedroom|bedroom|bathroom|ensuite|wc|hall|entrance hall|landing|corridor|garden room|extension|store|storage|wardrobe|room|dressing room|pantry|library|playroom|gym|swimming pool|pool|spa|cinema|games room|wine cellar|shower room|plant room|basement hall)( \d+)?$/i;

const KIN: RoomType[][] = [
  ["bedroom", "primary_bedroom"],
  ["kitchen", "kitchen_dining"],
  ["bathroom", "ensuite", "wc"],
];
const related = (a: RoomType, b: RoomType) => a === b || KIN.some((g) => g.includes(a) && g.includes(b));

/** Paint, floors, styles, names and furniture colours put onto the new layout's rooms, each room's onto the one that took its place. */
export function carryInterior(from: PlanDocument, to: PlanDocument, idPrefix: string, known: ReadonlyArray<{ from: Id; to: Id }> = []): CarriedOver {
  const list = (doc: PlanDocument) => floorsOf(doc).flatMap((level) => Object.values(level.rooms).map((room) => ({ level, room })));
  const [olds, news] = [list(from), list(to)];
  const pairs = new Map<Id, Id>(known.map((k) => [k.from, k.to]));
  const used = new Set(pairs.values());
  const tests: Array<(a: Room, b: Room) => boolean> = [(a, b) => a.type === b.type && a.name === b.name, (a, b) => a.type === b.type, (a, b) => related(a.type, b.type)];
  for (const test of tests) {
    for (const { room } of olds) {
      if (pairs.has(room.id)) continue;
      const match = news.find((n) => !used.has(n.room.id) && test(room, n.room));
      if (match) {
        pairs.set(room.id, match.room.id);
        used.add(match.room.id);
      }
    }
  }
  const lost: string[] = [];
  let carried = false;
  let doc = to;
  for (const [i, { level, room }] of olds.entries()) {
    const named = !USUAL_NAME.test(room.name.trim());
    const floor = room.floorMaterial && room.floorMaterial !== floorFor(room.type) ? room.floorMaterial : undefined;
    const changes = {
      ...(room.wallColour ? { wallColour: room.wallColour } : {}),
      ...(floor ? { floorMaterial: floor } : {}),
      ...(room.floorTone ? { floorTone: room.floorTone } : {}),
      ...(room.interiorStyle ? { interiorStyle: room.interiorStyle } : {}),
      ...(room.fittings ? { fittings: room.fittings } : {}),
    };
    const coloured = furnitureInRoom(level, room.id).filter((f) => f.colour || f.top || f.design);
    const dressed = Object.keys(changes).length > 0 || coloured.length > 0;
    if (!dressed && !named) continue;
    const target = pairs.get(room.id);
    if (!target) {
      lost.push(named ? `"${room.name}"` : `the look of the ${room.name.toLowerCase()} (there's no room like it now)`);
      continue;
    }
    const home = floorsOf(doc).find((l) => l.rooms[target])!;
    const commands: PlanCommand[] = [
      { type: "updateRoom", roomId: target, changes: { ...changes, ...(named ? { name: room.name } : {}) } },
      ...furnitureInRoom(home, target).flatMap((f): PlanCommand[] => {
        const like = coloured.find((c) => c.kind === f.kind);
        return like ? [{ type: "updateFurniture", furnitureId: f.id, changes: { ...(like.colour ? { colour: like.colour } : {}), ...(like.top ? { top: like.top } : {}), ...(like.design ? { design: like.design } : {}) } }] : [];
      }),
    ];
    const result = runAll(doc, commands, `${idPrefix}r${i}-`);
    if (result.ok) {
      doc = result.document;
      carried = true;
    } else lost.push(`the look of the ${room.name.toLowerCase()}`);
  }
  return { document: doc, kept: carried ? ["the rooms' own names, paint and floors"] : [], lost };
}
