import type { PlanCommand } from "../commands";
import { GLAZED_DOOR } from "../exterior/catalog";
import { houseOutline } from "../exterior/extensions";
import { compassSide, rearSideOf } from "../exterior/facing";
import { settle } from "../furniture/settle";
import { deriveLevelGeometry } from "../geometry/derive";
import { roundToPrecision } from "../geometry/numeric";
import { polygonArea } from "../geometry/polygons";
import type { Door, Id, Level, Opening, PlanDocument, Room, RoomType, Window } from "../plan/types";
import { runAll, wallsFacing } from "./exteriorTools";
import { hasFrontDoor } from "./frontDoor";
import { darkRooms } from "./garage";
import { layoutFaults } from "./knockOns";
import { PRIVATE_ROOMS, PRIVATE_WINDOW, roomsBeside } from "./windowRooms";

/**
 * New rooms inside a house whose outside stays: its walls are where they
 * were, so its windows and outside doors go back where they were too. One
 * moves along only where a new inside wall meets the outside wall, and goes
 * only where there's no place for it nearby.
 */

/** The old outside walls, floor by floor, each with the new one that stands in its place. */
export type SameWalls = ReadonlyArray<ReadonlyMap<Id, Id>>;

/** How far a window may slide to clear a new inside wall, m. */
const SLIDE = 1.2;
/** The least of its width a window may keep. */
const NARROWEST = 0.6;
/** Rooms an outside door is never left opening into. */
const NO_WAY_IN: ReadonlySet<RoomType> = new Set(["bathroom", "ensuite", "wc", "storage"]);

const isBedroom = (room: Room) => room.type === "bedroom" || room.type === "primary_bedroom";
/** Faults in how a house is walked through, which a missing outside door can cause. */
const waysIn = (document: PlanDocument) => [...layoutFaults(document).keys()].filter((key) => /:(way-in|indoors|through)$|^front-door$/.test(key));

/** Each outside wall of one house with the wall in the same place on the other; null when the two aren't the same outside. */
export function sameOutside(from: PlanDocument, to: PlanDocument): SameWalls | null {
  if (from.levels.length !== to.levels.length) return null;
  const out: Array<Map<Id, Id>> = [];
  for (const [i, level] of from.levels.entries()) {
    const [a, b] = [houseOutline(level), houseOutline(to.levels[i])];
    if (!a || !b || a.wallIds.length !== b.wallIds.length) return null;
    if (Math.abs(polygonArea({ outer: a.ring, holes: [] }) - polygonArea({ outer: b.ring, holes: [] })) > 0.05) return null;
    const [was, now] = [deriveLevelGeometry(level).axes, deriveLevelGeometry(to.levels[i]).axes];
    const pairs = new Map<Id, Id>();
    for (const id of a.wallIds) {
      const wall = was.get(id);
      const same = wall && b.wallIds.find((other) => {
        const o = now.get(other);
        return o && Math.hypot(o.start.x - wall.start.x, o.start.y - wall.start.y) < 0.02 && Math.hypot(o.end.x - wall.end.x, o.end.y - wall.end.y) < 0.02;
      });
      if (!same) return null;
      pairs.set(id, same);
    }
    out.push(pairs);
  }
  return out;
}

export interface KeptOpenings {
  document: PlanDocument;
  /** Windows and doors that aren't as they were, in words. */
  changed: string[];
  /** How much worse off the house is for it, to compare layouts: one for each that changed, more for a front door into a utility room. */
  cost: number;
  /** What the user should hear about where the doors lead now. */
  note: string | null;
}

/** Puts the windows and outside doors of `from` onto `to`, new rooms inside the same walls. */
export function keepOpenings(from: PlanDocument, to: PlanDocument, walls: SameWalls, idPrefix: string): KeptOpenings {
  let doc = to;
  let step = 0;
  const run = (commands: PlanCommand[]): boolean => {
    const result = runAll(doc, commands, `${idPrefix}q${step++}-`);
    if (result.ok) doc = result.document;
    return result.ok;
  };
  const counts = { moved: 0, small: 0, gone: 0, added: 0, doorsGone: 0, doorsAdded: 0 };

  from.levels.forEach((old, i) => {
    const pairs = walls[i];
    const outside = new Set(pairs.values());
    const planned = Object.values(doc.levels[i].openings).filter((o) => outside.has(o.wallId) && !(o.kind === "door" && o.garage));
    run(planned.map((o) => ({ type: "deleteOpening", openingId: o.id })));
    const roomAt = (wallId: Id, along: number): Room | undefined => {
      const level = doc.levels[i];
      return roomsBeside(level, wallId, along).map((id) => level.rooms[id])[0];
    };
    const clear = (o: Pick<Opening, "wallId" | "offset" | "width">) => Object.values(doc.levels[i].openings).every((e) => e.wallId !== o.wallId || o.offset + o.width <= e.offset + 1e-6 || o.offset >= e.offset + e.width - 1e-6);
    const put = (opening: Opening) => clear(opening) && run([{ type: "addOpening", opening }]);
    /** Puts an opening as near to its place as it goes, narrower if that's the only way. */
    const near = (o: Opening, fits: (room: Room) => boolean): "same" | "moved" | null => {
      for (const width of [o.width, ...(o.kind === "window" ? [roundToPrecision(o.width * 0.8), roundToPrecision(o.width * NARROWEST)] : [])]) {
        const middle = o.offset + o.width / 2;
        for (let d = 0; d <= SLIDE + 1e-9; d += 0.1) {
          for (const at of d ? [middle + d, middle - d] : [middle]) {
            const room = roomAt(o.wallId, at);
            const offset = roundToPrecision(at - width / 2);
            if (offset >= 0 && room && fits(room) && put({ ...o, offset, width })) return d || width !== o.width ? "moved" : "same";
          }
        }
      }
      return null;
    };

    const own = Object.values(old.openings).flatMap((o): Opening[] => (pairs.has(o.wallId) && !(o.kind === "door" && o.garage) ? [{ ...o, wallId: pairs.get(o.wallId)! }] : []));
    const front = new Set(wallsFacing(doc.levels[i], compassSide("front", rearSideOf(doc.levels[0]))));
    for (const door of own.filter((o): o is Door => o.kind === "door")) {
      // Off a bedroom, glass doors to the garden or a balcony are welcome; the way into the house isn't.
      const offBedroom = i > 0 || (!front.has(door.wallId) && door.width > GLAZED_DOOR);
      const kept = near(door, (room) => !NO_WAY_IN.has(room.type) && (offBedroom || !isBedroom(room)));
      if (kept === "moved") counts.moved++;
      if (!kept) counts.doorsGone++;
    }
    if (i === 0) {
      const doors = planned.filter((o) => o.kind === "door");
      const back = (o: Opening) => put(o) && ++counts.doorsAdded;
      if (!hasFrontDoor(doc.levels[0])) doors.filter((o) => front.has(o.wallId)).some(back);
      // The new rooms may count on a way in that isn't one of the old ones.
      const usual = new Set(waysIn(to));
      for (const door of doors) {
        if (doc.levels[0].openings[door.id] || !waysIn(doc).some((key) => !usual.has(key))) continue;
        const without = doc;
        const faults = waysIn(doc).length;
        if (!back(door) || waysIn(doc).length < faults) continue;
        doc = without;
        counts.doorsAdded--;
      }
    }

    for (const window of own.filter((o): o is Window => o.kind === "window")) {
      // A bay is built out again from the plain window, with the rest of the outside.
      const { bay: _bay, ...plain } = window;
      void _bay;
      const kept = near(plain, (room) => !PRIVATE_ROOMS.has(room.type) || (window.width <= PRIVATE_WINDOW.max && window.sillHeight >= PRIVATE_WINDOW.sillHeight - 0.2));
      if (kept === "moved") counts.moved++;
      if (kept) continue;
      // Where a bathroom is now, the window stays in its place but small and high.
      const width = Math.min(PRIVATE_WINDOW.width, window.width);
      const small: Window = { ...plain, width, offset: roundToPrecision(window.offset + (window.width - width) / 2), height: PRIVATE_WINDOW.height, sillHeight: PRIVATE_WINDOW.sillHeight };
      if (near(small, (room) => PRIVATE_ROOMS.has(room.type))) counts.small++;
      else counts.gone++;
    }

    // A room left without daylight gets the window its layout gave it.
    for (const roomId of darkRooms(doc.levels[i])) {
      const lights = planned.filter((o) => o.kind === "window" && roomAt(o.wallId, o.offset + o.width / 2)?.id === roomId).sort((a, b) => b.width - a.width);
      if (lights.some((o) => near(o, (room) => room.id === roomId))) counts.added++;
    }
  });

  const some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const changed = [
    ...(counts.moved ? [`${some(counts.moved, "window or door").replace("window or doors", "windows or doors")} moved along or narrowed to clear the new walls`] : []),
    ...(counts.small ? [`${some(counts.small, "window")} made small and high for a bathroom`] : []),
    ...(counts.gone ? [`${some(counts.gone, "window")} taken out`] : []),
    ...(counts.added ? [`${some(counts.added, "window")} added to a room that had none`] : []),
    ...(counts.doorsGone ? [`${some(counts.doorsGone, "outside door")} taken out`] : []),
    ...(counts.doorsAdded ? [`${some(counts.doorsAdded, "outside door")} added where the new rooms need a way in`] : []),
  ];
  const utility = throughUtility(doc) && !throughUtility(from);
  return { document: settle(to, doc, `${idPrefix}f`), changed, cost: Object.values(counts).reduce((a, b) => a + b, 0) + (utility ? 3 : 0), note: utility ? "The front door is where it was, and opens into the utility room now." : null };
}

/** Whether the only way in from the street is through a utility room. */
function throughUtility(document: PlanDocument): boolean {
  const level = document.levels[0];
  const street = new Set(wallsFacing(level, compassSide("front", rearSideOf(level))));
  const into = Object.values(level.openings).flatMap((o) => (o.kind === "door" && !o.garage && street.has(o.wallId) ? roomsBeside(level, o.wallId, o.offset + o.width / 2) : []));
  return into.length > 0 && into.every((id) => level.rooms[id].type === "utility");
}

/** The finish of each outside wall, as it was on the wall in the same place. */
export function sameFinishes(from: Level, pairs: ReadonlyMap<Id, Id>): PlanCommand[] {
  return [...pairs].flatMap(([id, wallId]): PlanCommand[] => {
    const { finish, finishColour } = from.walls[id];
    return finish ? [{ type: "setWallFinish", wallIds: [wallId], finish, colour: finishColour ?? null }] : [];
  });
}
